package com.ekspertizacamera.poc.net

import com.ekspertizacamera.poc.data.BridgeStatus
import com.ekspertizacamera.poc.data.PairingConfig
import com.ekspertizacamera.poc.data.PairingOffer
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.data.ServerPhoto
import com.ekspertizacamera.poc.data.TargetInfo
import com.ekspertizacamera.poc.security.PinnedTrustManager
import com.ekspertizacamera.poc.security.TlsFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

class BridgeApiException(
    val status: Int,
    val code: String,
    message: String,
    val durableOffset: Long? = null,
) : IOException(message)

class BridgeSession private constructor(
    private val client: OkHttpClient,
    private val baseUrl: String,
) {
    suspend fun pair(offer: PairingOffer, deviceName: String, clientCertPem: String): String = withContext(Dispatchers.IO) {
        val body = JSONObject()
            .put("token", offer.token)
            .put("deviceName", deviceName)
            .put("clientCertPem", clientCertPem)
        val response = execute(
            Request.Builder().url("$baseUrl/v1/pair").post(body.toString().toRequestBody(JSON_MEDIA)).build()
        )
        response.getString("deviceId")
    }

    suspend fun status(): BridgeStatus = withContext(Dispatchers.IO) {
        val o = execute(Request.Builder().url("$baseUrl/v1/status").get().build())
        val active = o.optJSONObject("activeTarget")
        BridgeStatus(
            bridgeId = o.optString("bridgeId"),
            name = o.nullableString("name"),
            activeTarget = if (active == null) null else TargetInfo(
                id = active.getString("id"),
                orderNo = active.getString("orderNo"),
                openedAt = active.nullableString("openedAt"),
            ),
            serverTime = o.nullableString("serverTime"),
        )
    }

    suspend fun initUpload(photo: PhotoRecord): ServerPhoto = withContext(Dispatchers.IO) {
        val body = JSONObject()
            .put("photoId", photo.id)
            .put("size", photo.size)
            .put("sha256", photo.sha256)
            .put("width", photo.width)
            .put("height", photo.height)
            .put("targetId", photo.targetId ?: JSONObject.NULL)
            .put("orderNo", photo.captureOrderNo ?: JSONObject.NULL)
        val o = execute(
            Request.Builder().url("$baseUrl/v1/uploads").post(body.toString().toRequestBody(JSON_MEDIA)).build()
        )
        parsePhoto(o)
    }

    suspend fun uploadChunk(photoId: String, offset: Long, bytes: ByteArray, length: Int = bytes.size): ServerPhoto = withContext(Dispatchers.IO) {
        val body = bytes.toRequestBody(OCTET_MEDIA, 0, length)
        val o = execute(
            Request.Builder().url("$baseUrl/v1/uploads/$photoId?offset=$offset").put(body).build()
        )
        parsePhoto(o)
    }

    suspend fun complete(photoId: String): ServerPhoto = withContext(Dispatchers.IO) {
        val o = execute(
            Request.Builder().url("$baseUrl/v1/uploads/$photoId/complete").post(ByteArray(0).toRequestBody(null)).build()
        )
        parsePhoto(o)
    }

    suspend fun getPhoto(photoId: String): ServerPhoto = withContext(Dispatchers.IO) {
        val o = execute(Request.Builder().url("$baseUrl/v1/uploads/$photoId").get().build())
        parsePhoto(o)
    }

    suspend fun listPhotos(): List<ServerPhoto> = withContext(Dispatchers.IO) {
        val o = execute(Request.Builder().url("$baseUrl/v1/photos").get().build())
        val arr = o.optJSONArray("photos") ?: JSONArray()
        val list = ArrayList<ServerPhoto>(arr.length())
        for (i in 0 until arr.length()) list.add(parsePhoto(arr.getJSONObject(i)))
        list
    }

    private fun execute(request: Request): JSONObject {
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                var code = "http_${response.code}"
                var message = "Računar je odbio zahtev (${response.code})."
                var durableOffset: Long? = null
                try {
                    val err = JSONObject(text)
                    code = err.optString("error", code)
                    message = err.optString("message", message)
                    if (!err.isNull("durableOffset")) durableOffset = err.optLong("durableOffset")
                } catch (_: Exception) {
                }
                throw BridgeApiException(response.code, code, message, durableOffset)
            }
            if (text.isBlank()) return JSONObject()
            return JSONObject(text)
        }
    }

    private fun parsePhoto(o: JSONObject): ServerPhoto = ServerPhoto(
        photoId = o.optString("photoId"),
        state = o.optString("state", "uploading"),
        orderNo = o.nullableString("orderNo"),
        offset = o.optLong("offset", 0),
        size = o.optLong("size", 0),
        sha256 = o.nullableString("sha256") ?: o.nullableString("expectedSha256"),
        reason = o.nullableString("reason"),
        duplicateAck = o.optBoolean("duplicateAck", false),
    )

    private fun JSONObject.nullableString(name: String): String? =
        if (!has(name) || isNull(name)) null else optString(name)

    companion object {
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
        private val OCTET_MEDIA = "application/octet-stream".toMediaType()

        /**
         * Creates a pinned HTTPS session. Client authentication uses the device private
         * key in Android Keystore and the registered self-signed certificate.
         */
        fun create(config: PairingConfig, timeoutSeconds: Long = 8): BridgeSession {
            val tls = TlsFactory.create(config, withClientCertificate = true)
            val trust = PinnedTrustManager(config.serverPin)
            val builder = OkHttpClient.Builder()
                .sslSocketFactory(tls.socketFactory, trust)
                // Server identity is authenticated by the pinned SPKI; the IP/host can
                // legitimately change after DHCP or mDNS resolution.
                .hostnameVerifier { _, _ -> true }
                .connectTimeout(timeoutSeconds, TimeUnit.SECONDS)
                .readTimeout(maxOf(timeoutSeconds, 10), TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .retryOnConnectionFailure(false)
                .connectionPool(okhttp3.ConnectionPool(2, 1, TimeUnit.MINUTES))
            if (timeoutSeconds <= 10) {
                builder.callTimeout(timeoutSeconds + 2, TimeUnit.SECONDS)
            } else {
                builder.callTimeout(0, TimeUnit.SECONDS)
            }
            return BridgeSession(builder.build(), "https://${config.host}:${config.port}")
        }

        fun pairing(offer: PairingOffer): BridgeSession {
            val dummy = PairingConfig(
                bridgeId = offer.bridgeId,
                bridgeName = offer.bridgeName,
                host = offer.host,
                port = offer.port,
                serverPin = offer.serverPin,
                deviceId = "",
                deviceName = "",
                clientCertPem = "",
            )
            val tls = TlsFactory.create(dummy, withClientCertificate = false)
            val trust = PinnedTrustManager(offer.serverPin)
            val client = OkHttpClient.Builder()
                .sslSocketFactory(tls.socketFactory, trust)
                .hostnameVerifier { _, _ -> true }
                .connectTimeout(6, TimeUnit.SECONDS)
                .readTimeout(8, TimeUnit.SECONDS)
                .writeTimeout(8, TimeUnit.SECONDS)
                .callTimeout(12, TimeUnit.SECONDS)
                .retryOnConnectionFailure(false)
                .build()
            return BridgeSession(client, "https://${offer.host}:${offer.port}")
        }
    }
}
