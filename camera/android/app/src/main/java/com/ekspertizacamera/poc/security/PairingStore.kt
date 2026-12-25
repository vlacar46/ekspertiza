package com.ekspertizacamera.poc.security

import android.content.Context
import com.ekspertizacamera.poc.data.PairingConfig

class PairingStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("pairing", Context.MODE_PRIVATE)

    fun load(): PairingConfig? {
        val bridgeId = prefs.getString("bridge_id", null) ?: return null
        val deviceId = prefs.getString("device_id", null) ?: return null
        val pin = prefs.getString("server_pin", null) ?: return null
        val host = prefs.getString("host", null) ?: return null
        val port = prefs.getInt("port", 0)
        val pem = prefs.getString("client_cert_pem", null) ?: return null
        if (port <= 0) return null
        return PairingConfig(
            bridgeId = bridgeId,
            bridgeName = prefs.getString("bridge_name", "Ekspertiza") ?: "Ekspertiza",
            host = host,
            port = port,
            serverPin = pin,
            deviceId = deviceId,
            deviceName = prefs.getString("device_name", "Android") ?: "Android",
            clientCertPem = pem,
        )
    }

    fun save(config: PairingConfig) {
        prefs.edit()
            .putString("bridge_id", config.bridgeId)
            .putString("bridge_name", config.bridgeName)
            .putString("host", config.host)
            .putInt("port", config.port)
            .putString("server_pin", config.serverPin)
            .putString("device_id", config.deviceId)
            .putString("device_name", config.deviceName)
            .putString("client_cert_pem", config.clientCertPem)
            .apply()
    }

    fun updateEndpoint(host: String, port: Int) {
        prefs.edit().putString("host", host).putInt("port", port).apply()
    }

    fun clear() {
        prefs.edit().clear().apply()
    }
}
