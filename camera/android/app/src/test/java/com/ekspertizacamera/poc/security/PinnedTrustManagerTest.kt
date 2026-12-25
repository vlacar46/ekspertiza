package com.ekspertizacamera.poc.security

import org.bouncycastle.asn1.x509.AlgorithmIdentifier
import org.bouncycastle.asn1.x9.X9ObjectIdentifiers
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.ContentSigner
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Date
import javax.security.auth.x500.X500Principal

class PinnedTrustManagerTest {
    private fun selfSigned(): X509Certificate {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        val kp = kpg.generateKeyPair()
        val now = System.currentTimeMillis()
        val subject = X500Principal("CN=bridge-test")
        val signer = object : ContentSigner {
            private val out = ByteArrayOutputStream()
            override fun getOutputStream() = out
            override fun getAlgorithmIdentifier(): AlgorithmIdentifier = AlgorithmIdentifier(X9ObjectIdentifiers.ecdsa_with_SHA256)
            override fun getSignature(): ByteArray {
                val sig = Signature.getInstance("SHA256withECDSA")
                sig.initSign(kp.private)
                sig.update(out.toByteArray())
                return sig.sign()
            }
        }
        val holder = JcaX509v3CertificateBuilder(
            subject,
            BigInteger.valueOf(42),
            Date(now - 60_000),
            Date(now + 3_600_000),
            subject,
            kp.public,
        ).build(signer)
        return CertificateFactory.getInstance("X.509")
            .generateCertificate(holder.encoded.inputStream()) as X509Certificate
    }

    private fun pin(cert: X509Certificate): String =
        MessageDigest.getInstance("SHA-256").digest(cert.publicKey.encoded).joinToString("") { "%02x".format(it) }

    @Test
    fun acceptsOnlyThePinnedSpki() {
        val cert = selfSigned()
        PinnedTrustManager(pin(cert)).checkServerTrusted(arrayOf(cert), "ECDHE_ECDSA")
    }

    @Test
    fun rejectsWrongPin() {
        val cert = selfSigned()
        val wrong = pin(cert).map { if (it == '0') '1' else '0' }.joinToString("")
        assertThrows(PinMismatchException::class.java) {
            PinnedTrustManager(wrong).checkServerTrusted(arrayOf(cert), "ECDHE_ECDSA")
        }
    }

    @Test
    fun rejectsEmptyChain() {
        val cert = selfSigned()
        assertThrows(PinMismatchException::class.java) {
            PinnedTrustManager(pin(cert)).checkServerTrusted(emptyArray(), "ECDHE_ECDSA")
        }
    }
}
