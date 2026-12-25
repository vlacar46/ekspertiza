package com.ekspertizacamera.poc.data

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

class PhotoDatabase(context: Context) : SQLiteOpenHelper(context, "ekspertiza_camera_poc.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE photos (
                id TEXT PRIMARY KEY NOT NULL,
                file_name TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                size INTEGER NOT NULL,
                width INTEGER NOT NULL,
                height INTEGER NOT NULL,
                captured_at INTEGER NOT NULL,
                order_no TEXT,
                capture_order_no TEXT,
                target_id TEXT,
                state TEXT NOT NULL,
                offset INTEGER NOT NULL,
                server_state TEXT,
                server_order_no TEXT,
                server_reason TEXT,
                last_error TEXT,
                attempts INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                completed_at INTEGER
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_photos_state ON photos(state)")
        db.execSQL("CREATE INDEX idx_photos_order ON photos(order_no)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // PoC schema v1 only; Phase 2 will introduce explicit migrations.
        db.execSQL("DROP TABLE IF EXISTS photos")
        onCreate(db)
    }

    fun insert(r: PhotoRecord) {
        writableDatabase.insertOrThrow("photos", null, values(r, includeId = true))
    }

    fun update(r: PhotoRecord) {
        writableDatabase.update("photos", values(r, includeId = false), "id = ?", arrayOf(r.id))
    }

    fun delete(id: String) {
        writableDatabase.delete("photos", "id = ?", arrayOf(id))
    }

    fun get(id: String): PhotoRecord? {
        readableDatabase.query("photos", null, "id = ?", arrayOf(id), null, null, null).use { c ->
            return if (c.moveToFirst()) read(c) else null
        }
    }

    fun listAll(): List<PhotoRecord> {
        val result = ArrayList<PhotoRecord>()
        readableDatabase.query("photos", null, null, null, null, null, "captured_at DESC").use { c ->
            while (c.moveToNext()) result.add(read(c))
        }
        return result
    }

    fun listByStates(states: List<String>): List<PhotoRecord> {
        if (states.isEmpty()) return emptyList()
        val placeholders = states.joinToString(",") { "?" }
        val result = ArrayList<PhotoRecord>()
        readableDatabase.query("photos", null, "state IN ($placeholders)", states.toTypedArray(), null, null, "captured_at ASC").use { c ->
            while (c.moveToNext()) result.add(read(c))
        }
        return result
    }

    private fun values(r: PhotoRecord, includeId: Boolean): ContentValues {
        val v = ContentValues()
        if (includeId) v.put("id", r.id)
        v.put("file_name", r.fileName)
        v.put("sha256", r.sha256)
        v.put("size", r.size)
        v.put("width", r.width)
        v.put("height", r.height)
        v.put("captured_at", r.capturedAt)
        if (r.orderNo == null) v.putNull("order_no") else v.put("order_no", r.orderNo)
        if (r.captureOrderNo == null) v.putNull("capture_order_no") else v.put("capture_order_no", r.captureOrderNo)
        if (r.targetId == null) v.putNull("target_id") else v.put("target_id", r.targetId)
        v.put("state", r.state)
        v.put("offset", r.offset)
        if (r.serverState == null) v.putNull("server_state") else v.put("server_state", r.serverState)
        if (r.serverOrderNo == null) v.putNull("server_order_no") else v.put("server_order_no", r.serverOrderNo)
        if (r.serverReason == null) v.putNull("server_reason") else v.put("server_reason", r.serverReason)
        if (r.lastError == null) v.putNull("last_error") else v.put("last_error", r.lastError)
        v.put("attempts", r.attempts)
        v.put("updated_at", r.updatedAt)
        if (r.completedAt == null) v.putNull("completed_at") else v.put("completed_at", r.completedAt)
        return v
    }

    private fun read(c: Cursor): PhotoRecord {
        fun nullableString(name: String): String? {
            val i = c.getColumnIndexOrThrow(name)
            return if (c.isNull(i)) null else c.getString(i)
        }
        fun nullableLong(name: String): Long? {
            val i = c.getColumnIndexOrThrow(name)
            return if (c.isNull(i)) null else c.getLong(i)
        }
        return PhotoRecord(
            id = c.getString(c.getColumnIndexOrThrow("id")),
            fileName = c.getString(c.getColumnIndexOrThrow("file_name")),
            sha256 = c.getString(c.getColumnIndexOrThrow("sha256")),
            size = c.getLong(c.getColumnIndexOrThrow("size")),
            width = c.getInt(c.getColumnIndexOrThrow("width")),
            height = c.getInt(c.getColumnIndexOrThrow("height")),
            capturedAt = c.getLong(c.getColumnIndexOrThrow("captured_at")),
            orderNo = nullableString("order_no"),
            captureOrderNo = nullableString("capture_order_no"),
            targetId = nullableString("target_id"),
            state = c.getString(c.getColumnIndexOrThrow("state")),
            offset = c.getLong(c.getColumnIndexOrThrow("offset")),
            serverState = nullableString("server_state"),
            serverOrderNo = nullableString("server_order_no"),
            serverReason = nullableString("server_reason"),
            lastError = nullableString("last_error"),
            attempts = c.getInt(c.getColumnIndexOrThrow("attempts")),
            updatedAt = c.getLong(c.getColumnIndexOrThrow("updated_at")),
            completedAt = nullableLong("completed_at"),
        )
    }
}
