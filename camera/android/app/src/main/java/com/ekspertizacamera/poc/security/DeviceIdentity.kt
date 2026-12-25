package com.ekspertizacamera.poc.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.AlgorithmIdentifier
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.ExtendedKeyUsage
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.KeyPurposeId
import org.bouncycastle.asn1.x509.KeyUsage
import org.bouncycastle.asn1.x9.X9ObjectIdentifiers
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.ContentSigner
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Date
import java.util.concurrent.TimeUnit

data class DeviceKey(val certPem: String, val certificate: X509Certificate)

object DeviceIdentity {
    const val ALIAS = "ekspertiza_camera_device_key"
    private const val IDENTITY_PREFS = "device_identity"
    private const val CERT_PEM_KEY = "cert_pem"

    fun ensureIdentity(context: Context, forceNew: Boolean = false): DeviceKey {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(IDENTITY_PREFS, Context.MODE_PRIVATE)
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val storedPem = prefs.getString(CERT_PEM_KEY, null)
        if (!forceNew && ks.containsAlias(ALIAS) && storedPem != null) {
            return DeviceKey(storedPem, parseCertificate(storedPem))
        }

        if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS)
        prefs.edit().remove(CERT_PEM_KEY).apply()

        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            // NONE is required for Conscrypt's TLS 1.2/1.3 client-certificate signing
            // (raw ECDSA over the handshake transcript); SHA-* is used for our cert issuance.
            .setDigests(
                KeyProperties.DIGEST_NONE,
                KeyProperties.DIGEST_SHA256,
                KeyProperties.DIGEST_SHA384,
                KeyProperties.DIGEST_SHA512,
            )
            .setUserAuthenticationRequired(false)
            .build()
        kpg.initialize(spec)
        val keyPair = kpg.generateKeyPair()
        val privateKey = ks.getKey(ALIAS, null) as PrivateKey

        val now = System.currentTimeMillis()
        val subject = X500Name("CN=EkspertizaCamera-" + randomHex(6))
        val serial = BigInteger(80, SecureRandom())
        val builder = JcaX509v3CertificateBuilder(
            subject,
            serial,
            Date(now - TimeUnit.DAYS.toMillis(1)),
            Date(now + TimeUnit.DAYS.toMillis(3650)),
            subject,
            keyPair.public,
        )
        builder.addExtension(Extension.basicConstraints, true, BasicConstraints(false))
        builder.addExtension(Extension.keyUsage, true, KeyUsage(KeyUsage.digitalSignature))
        builder.addExtension(Extension.extendedKeyUsage, true, ExtendedKeyUsage(KeyPurposeId.id_kp_clientAuth))
        val holder = builder.build(AndroidKeystoreContentSigner(privateKey))
        val cert = CertificateFactory.getInstance("X.509")
            .generateCertificate(ByteArrayInputStream(holder.encoded)) as X509Certificate
        val pem = toPem(cert)
        prefs.edit().putString(CERT_PEM_KEY, pem).apply()
        return DeviceKey(pem, cert)
    }

    fun parsePem(pem: String): X509Certificate = parseCertificate(pem)

    private fun parseCertificate(pem: String): X509Certificate {
        val der = Base64.decode(pem.replace("-----BEGIN CERTIFICATE-----", "").replace("-----END CERTIFICATE-----", "").replace("\\s".toRegex(), ""), Base64.DEFAULT)
        return CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(der)) as X509Certificate
    }

    private fun toPem(cert: X509Certificate): String {
        val b64 = Base64.encodeToString(cert.encoded, Base64.NO_WRAP)
        return buildString {
            append("-----BEGIN CERTIFICATE-----\n")
            b64.chunked(64).forEach { append(it).append('\n') }
            append("-----END CERTIFICATE-----\n")
        }
    }

    private fun randomHex(bytes: Int): String =
        ByteArray(bytes).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }

    private class AndroidKeystoreContentSigner(private val privateKey: PrivateKey) : ContentSigner {
        private val out = ByteArrayOutputStream()

        override fun getOutputStream(): OutputStream = out

        override fun getAlgorithmIdentifier(): AlgorithmIdentifier =
            AlgorithmIdentifier(X9ObjectIdentifiers.ecdsa_with_SHA256)

        override fun getSignature(): ByteArray {
            // The key material never leaves Android Keystore; signing is delegated to its provider.
            // The key lives in AndroidKeyStore, but the Signature JCA service is the
            // platform provider (AndroidKeyStore does not expose SHA256withECDSA itself).
            val sig = Signature.getInstance("SHA256withECDSA")
            sig.initSign(privateKey)
            sig.update(out.toByteArray())
            return sig.sign()
        }
    }
}
