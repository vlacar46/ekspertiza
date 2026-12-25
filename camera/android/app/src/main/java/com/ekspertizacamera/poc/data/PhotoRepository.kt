package com.ekspertizacamera.poc.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import java.util.UUID

class PhotoRepository(context: Context) {
    private val appContext = context.applicationContext
    private val db = PhotoDatabase(appContext)
    private val photosDir = File(appContext.filesDir, "photos").apply { mkdirs() }

    private fun notifyChanged() {
        _changes.update { it + 1 }
    }

    fun newPhotoFile(): File {
        photosDir.mkdirs()
        return File(photosDir, UUID.randomUUID().toString() + ".jpg")
    }

    fun fileFor(recordId: String): File? = db.get(recordId)?.let { File(photosDir, it.fileName) }

    suspend fun addCaptured(file: File, width: Int, height: Int, target: CaptureTarget?): PhotoRecord = withContext(Dispatchers.IO) {
        require(file.exists()) { "Captured file does not exist" }
        require(file.parentFile?.canonicalPath == photosDir.canonicalPath) { "Captured file is outside app photo storage" }
        val now = System.currentTimeMillis()
        val id = file.nameWithoutExtension
        val rec = PhotoRecord(
            id = id,
            fileName = file.name,
            sha256 = sha256(file),
            size = file.length(),
            width = width,
            height = height,
            capturedAt = now,
            orderNo = target?.orderNo,
            captureOrderNo = target?.orderNo,
            targetId = target?.id,
            state = LocalStates.PENDING,
            offset = 0,
            serverState = null,
            serverOrderNo = null,
            serverReason = null,
            lastError = null,
            attempts = 0,
            updatedAt = now,
            completedAt = null,
        )
        db.insert(rec)
        notifyChanged()
        rec
    }

    suspend fun listAll(): List<PhotoRecord> = withContext(Dispatchers.IO) { db.listAll() }

    suspend fun get(id: String): PhotoRecord? = withContext(Dispatchers.IO) { db.get(id) }

    suspend fun exists(id: String): Boolean = withContext(Dispatchers.IO) { db.get(id) != null }

    suspend fun pendingForUpload(): List<PhotoRecord> = withContext(Dispatchers.IO) {
        db.listByStates(listOf(LocalStates.PENDING, LocalStates.UPLOADING))
    }

    suspend fun pendingCount(): Int = withContext(Dispatchers.IO) {
        db.listByStates(listOf(LocalStates.PENDING, LocalStates.UPLOADING)).size
    }

    suspend fun deleteLocal(id: String) = withContext(Dispatchers.IO) {
        // Deliberately local-only: the phone never asks the bridge to delete its copy.
        val rec = db.get(id)
        db.delete(id)
        if (rec != null) File(photosDir, rec.fileName).delete()
        notifyChanged()
    }

    suspend fun setProgress(id: String, offset: Long, state: String, clearError: Boolean = true) = withContext(Dispatchers.IO) {
        val rec = db.get(id) ?: return@withContext
        db.update(rec.copy(
            offset = offset,
            state = state,
            lastError = if (clearError) null else rec.lastError,
            updatedAt = System.currentTimeMillis(),
        ))
        notifyChanged()
    }

    suspend fun setTransientError(id: String, message: String) = withContext(Dispatchers.IO) {
        val rec = db.get(id) ?: return@withContext
        db.update(rec.copy(
            lastError = message,
            attempts = rec.attempts + 1,
            updatedAt = System.currentTimeMillis(),
        ))
        notifyChanged()
    }

    suspend fun setFailed(id: String, message: String) = withContext(Dispatchers.IO) {
        val rec = db.get(id) ?: return@withContext
        db.update(rec.copy(
            state = LocalStates.FAILED,
            lastError = message,
            attempts = rec.attempts + 1,
            updatedAt = System.currentTimeMillis(),
        ))
        notifyChanged()
    }

    suspend fun retry(id: String) = withContext(Dispatchers.IO) {
        val rec = db.get(id) ?: return@withContext
        db.update(rec.copy(
            state = if (rec.offset > 0) LocalStates.UPLOADING else LocalStates.PENDING,
            lastError = null,
            updatedAt = System.currentTimeMillis(),
        ))
        notifyChanged()
    }

    suspend fun applyServerPhoto(id: String, sp: ServerPhoto): PhotoRecord? = withContext(Dispatchers.IO) {
        val rec = db.get(id) ?: return@withContext null
        val updated = applyTo(rec, sp)
        db.update(updated)
        notifyChanged()
        updated
    }

    suspend fun applyServerList(photos: List<ServerPhoto>) = withContext(Dispatchers.IO) {
        var changed = false
        for (sp in photos) {
            val rec = db.get(sp.photoId) ?: continue
            if (sp.state == "assigned" || sp.state == "unassigned") {
                val updated = applyTo(rec, sp)
                if (updated != rec) {
                    db.update(updated)
                    changed = true
                }
            }
        }
        if (changed) notifyChanged()
    }

    private fun applyTo(rec: PhotoRecord, sp: ServerPhoto): PhotoRecord {
        val now = System.currentTimeMillis()
        return when (sp.state) {
            "assigned" -> {
                val targetOrder = sp.orderNo ?: rec.orderNo
                if (rec.state == LocalStates.ASSIGNED && rec.orderNo == targetOrder &&
                    rec.offset == sp.size && rec.serverState == "assigned" &&
                    rec.serverOrderNo == sp.orderNo && rec.serverReason == null && rec.lastError == null
                ) rec
                else rec.copy(
                    state = LocalStates.ASSIGNED,
                    orderNo = targetOrder,
                    offset = sp.size,
                    serverState = sp.state,
                    serverOrderNo = sp.orderNo,
                    serverReason = null,
                    lastError = null,
                    updatedAt = now,
                    completedAt = rec.completedAt ?: now,
                )
            }
            "unassigned" -> {
                if (rec.state == LocalStates.WAITING && rec.orderNo == null &&
                    rec.offset == sp.size && rec.serverState == "unassigned" &&
                    rec.serverReason == sp.reason && rec.lastError == null
                ) rec
                else rec.copy(
                    state = LocalStates.WAITING,
                    orderNo = null,
                    offset = sp.size,
                    serverState = sp.state,
                    serverOrderNo = null,
                    serverReason = sp.reason,
                    lastError = null,
                    updatedAt = now,
                    completedAt = rec.completedAt ?: now,
                )
            }
            else -> rec
        }
    }

    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(256 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    companion object {
        // Shared per-process change signal so the UI refreshes when WorkManager or the
        // connection loop updates the SQLite evidence while the screen is open.
        private val _changes = MutableStateFlow(0L)
        val changes: StateFlow<Long> = _changes.asStateFlow()
    }
}
