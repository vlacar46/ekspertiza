package com.ekspertizacamera.poc.security

import com.ekspertizacamera.poc.data.PairingConfig
import java.net.Socket
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Principal
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLContext
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager

class PinMismatchException(message: String) : CertificateException(message)

/**
 * The bridge uses a self-signed server certificate. Instead of relying on a public
 * CA or on user-installed CAs, the app trusts exactly the SPKI SHA-256 fingerprint
 * delivered by the pairing QR code and verified on every later connection.
 */
class PinnedTrustManager(pinHex: String) : X509TrustManager {
    private val expectedPin = parsePin(pinHex)

    override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
        val leaf = chain?.firstOrNull() ?: throw PinMismatchException("Server did not present a certificate")
        leaf.checkValidity()
        val actualPin = MessageDigest.getInstance("SHA-256").digest(leaf.publicKey.encoded)
        if (!MessageDigest.isEqual(expectedPin, actualPin)) {
            throw PinMismatchException("Server certificate SPKI pin does not match the paired computer")
        }
    }

    override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) {
        throw CertificateException("Client certificates are not validated by the app trust manager")
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()

    private fun parsePin(hex: String): ByteArray {
        val clean = hex.trim().lowercase()
        require(clean.length == 64 && clean.all { it in "0123456789abcdef" }) { "Invalid server pin" }
        return ByteArray(32) { i -> clean.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
    }
}

class ClientKeyManager(
    private val keyStore: KeyStore,
    private val alias: String,
    private val chain: Array<X509Certificate>,
) : X509ExtendedKeyManager() {
    override fun getClientAliases(keyType: String?, issuers: Array<Principal>?): Array<String> = arrayOf(alias)
    override fun chooseClientAlias(keyType: Array<String>?, issuers: Array<Principal>?, socket: Socket?): String = alias
    override fun chooseEngineClientAlias(keyType: Array<String>?, issuers: Array<Principal>?, engine: SSLEngine?): String = alias
    override fun getServerAliases(keyType: String?, issuers: Array<Principal>?): Array<String>? = null
    override fun chooseServerAlias(keyType: String?, issuers: Array<Principal>?, socket: Socket?): String? = null
    override fun chooseEngineServerAlias(keyType: String?, issuers: Array<Principal>?, engine: SSLEngine?): String? = null
    override fun getCertificateChain(alias: String?): Array<X509Certificate>? = if (alias == this.alias) chain else null
    override fun getPrivateKey(alias: String?): PrivateKey? {
        if (alias != this.alias) return null
        return keyStore.getKey(this.alias, null) as? PrivateKey
    }
}

object TlsFactory {
    fun create(config: PairingConfig, withClientCertificate: Boolean): SSLContext {
        val trustManager = PinnedTrustManager(config.serverPin)
        val keyManagers = if (withClientCertificate) {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val cert = DeviceIdentity.parsePem(config.clientCertPem)
            arrayOf<javax.net.ssl.KeyManager>(ClientKeyManager(ks, DeviceIdentity.ALIAS, arrayOf(cert)))
        } else null
        val context = SSLContext.getInstance("TLS")
        context.init(keyManagers, arrayOf<X509TrustManager>(trustManager), SecureRandom())
        return context
    }
}
