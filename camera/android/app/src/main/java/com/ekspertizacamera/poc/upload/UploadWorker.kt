package com.ekspertizacamera.poc.upload

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import com.ekspertizacamera.poc.App
import com.ekspertizacamera.poc.MainActivity
import com.ekspertizacamera.poc.data.LocalStates
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.data.PhotoRepository
import com.ekspertizacamera.poc.net.BridgeApiException
import com.ekspertizacamera.poc.net.BridgeSession
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit
import kotlin.math.min

class UploadWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as App
        val config = app.container.pairingStore.load() ?: return Result.success()
        val repo = app.container.photos
        val pending = repo.pendingForUpload()
        if (pending.isEmpty()) return Result.success()

        try {
            setForeground(createForegroundInfo())
        } catch (e: Exception) {
            // On some OEM/API combinations a foreground promotion can be refused.
            // The durable queue still makes progress while the process is alive.
            Log.w(TAG, "Foreground promotion failed: ${e.javaClass.simpleName}")
        }

        val session = try {
            BridgeSession.create(config, timeoutSeconds = 20)
        } catch (e: Exception) {
            return Result.retry()
        }

        var retryNeeded = false
        for (photo in pending) {
            if (!repo.exists(photo.id)) continue
            try {
                uploadOne(repo, session, photo)
            } catch (e: BridgeApiException) {
                val transient = e.status == 401 || e.status == 403 || e.status == 408 || e.status == 429 || e.status >= 500 ||
                    e.code == "offset_mismatch" || e.code == "upload_incomplete"
                if (transient) {
                    repo.setTransientError(photo.id, humanMessage(e))
                    retryNeeded = true
                    break
                }
                repo.setFailed(photo.id, humanMessage(e))
            } catch (e: IOException) {
                // Wi-Fi loss, bridge restart, timeout: keep the local original and
                // resume from the last offset confirmed by the bridge.
                repo.setTransientError(photo.id, "Veza prekinuta — prenos se nastavlja")
                retryNeeded = true
                break
            } catch (e: Exception) {
                repo.setFailed(photo.id, e.message ?: "Nepoznata greška pri slanju")
            }
        }
        return if (retryNeeded) Result.retry() else Result.success()
    }

    private suspend fun uploadOne(repo: PhotoRepository, session: BridgeSession, photo: PhotoRecord) {
        val init = session.initUpload(photo)
        if (init.state != "uploading") {
            // Idempotent server response: already completed or explicitly assigned.
            repo.applyServerPhoto(photo.id, init)
            return
        }

        var offset = init.offset
        repo.setProgress(photo.id, offset, LocalStates.UPLOADING, clearError = true)
        val file = repo.fileFor(photo.id)
        if (file == null || !file.exists()) {
            repo.setFailed(photo.id, "Lokalni fajl fotografije nedostaje")
            return
        }

        RandomAccessFile(file, "r").use { raf ->
            while (offset < photo.size) {
                if (!repo.exists(photo.id)) return // deleted by user during transfer
                val n = min(CHUNK_BYTES.toLong(), photo.size - offset).toInt()
                raf.seek(offset)
                val chunk = ByteArray(n)
                raf.readFully(chunk)
                val result = session.uploadChunk(photo.id, offset, chunk)
                offset = result.offset
                repo.setProgress(photo.id, offset, LocalStates.UPLOADING)
            }
        }
        if (!repo.exists(photo.id)) return
        val done = session.complete(photo.id)
        repo.applyServerPhoto(photo.id, done)
    }

    private fun humanMessage(e: BridgeApiException): String = when (e.code) {
        "invalid_jpeg" -> "Fotografija nije validan JPEG ili prelazi 12 MP."
        "sha256_mismatch" -> "SHA-256 provera nije uspela; fotografija nije prihvaćena."
        "unknown_device", "client_certificate_required" -> "Telefon više nije uparen sa računarom."
        "offset_mismatch", "upload_incomplete" -> "Prenos se nastavlja od potvrđenog offseta."
        else -> e.message ?: "Računar je odbio fotografiju."
    }

    private fun createForegroundInfo(): ForegroundInfo {
        createChannel(applicationContext)
        val intent = Intent(applicationContext, MainActivity::class.java)
        val pendingIntent = PendingIntent.getActivity(
            applicationContext, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("Ekspertiza Camera")
            .setContentText("Prenos fotografija na računar…")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pendingIntent)
            .build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(NOTIFICATION_ID, notification)
        }
    }

    companion object {
        private const val TAG = "EkspertizaUpload"
        private const val CHANNEL_ID = "photo_uploads"
        private const val NOTIFICATION_ID = 4101
        private const val CHUNK_BYTES = 512 * 1024

        fun createChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(CHANNEL_ID, "Prenos fotografija", NotificationManager.IMPORTANCE_LOW)
            channel.description = "Obaveštenje dok se fotografije šalju na računar"
            nm.createNotificationChannel(channel)
        }
    }
}
