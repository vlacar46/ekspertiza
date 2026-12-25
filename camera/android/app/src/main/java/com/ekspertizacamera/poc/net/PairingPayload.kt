package com.ekspertizacamera.poc.net

import android.net.Uri
import com.ekspertizacamera.poc.data.PairingOffer

object PairingPayload {
    private val HEX_64 = Regex("^[0-9a-fA-F]{64}$")
    private val HEX_TOKEN = Regex("^[0-9a-fA-F]{16,128}$")
    private val ID_REGEX = Regex("^[A-Za-z0-9_-]{1,80}$")

    fun parse(uriString: String): PairingOffer {
        val uri = Uri.parse(uriString.trim())
        require(uri.scheme == "ekspertiza-cam" && uri.host == "pair") { "Ovo nije Ekspertiza Camera QR kod." }
        require(uri.getQueryParameter("v") == "1") { "Nepodržana verzija QR koda." }
        val bridgeId = uri.getQueryParameter("id").orEmpty()
        val host = uri.getQueryParameter("host").orEmpty()
        val port = uri.getQueryParameter("port")?.toIntOrNull() ?: 0
        val pin = uri.getQueryParameter("fp").orEmpty().lowercase()
        val token = uri.getQueryParameter("token").orEmpty().lowercase()
        val name = uri.getQueryParameter("name").orEmpty().ifBlank { "Ekspertiza" }
        require(ID_REGEX.matches(bridgeId)) { "QR kod nema ispravan ID računara." }
        require(host.isNotBlank() && host.length <= 253 && host.none { it.isWhitespace() || it == '/' || it == '\\' }) { "QR kod nema ispravnu adresu računara." }
        require(port in 1..65535) { "QR kod nema ispravan port." }
        require(HEX_64.matches(pin)) { "QR kod nema ispravan otisak sertifikata." }
        require(HEX_TOKEN.matches(token)) { "QR kod nema ispravan jednokratni ključ." }
        return PairingOffer(bridgeId, host, port, pin, token, name)
    }
}
