package pe.yapealert.core.security

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Computes SHA-256 digests and HMAC-SHA256 request signatures matching the backend contract:
 *   HMAC_SHA256(device_secret, METHOD + "|" + PATH + "|" + TIMESTAMP + "|" + NONCE + "|" + SHA256_HEX(RAW_BODY))
 */
object HmacSigner {

    fun sha256Hex(input: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input)
        return digest.toHexString()
    }

    fun sha256Hex(input: String): String =
        sha256Hex(input.toByteArray(StandardCharsets.UTF_8))

    fun signRequest(
        deviceSecret: String,
        method: String,
        path: String,
        timestampMs: Long,
        nonce: String,
        rawBody: ByteArray
    ): String {
        val bodyHash = sha256Hex(rawBody)
        val canonical = "${method.uppercase()}|$path|$timestampMs|$nonce|$bodyHash"
        val mac = Mac.getInstance("HmacSHA256")
        val keySpec = SecretKeySpec(deviceSecret.toByteArray(StandardCharsets.UTF_8), "HmacSHA256")
        mac.init(keySpec)
        val signature = mac.doFinal(canonical.toByteArray(StandardCharsets.UTF_8))
        return signature.toHexString()
    }

    private fun ByteArray.toHexString(): String =
        joinToString(separator = "") { "%02x".format(it) }
}
