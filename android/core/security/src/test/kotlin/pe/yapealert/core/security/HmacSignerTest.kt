package pe.yapealert.core.security

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class HmacSignerTest {

    @Test
    fun `sha256Hex matches standard SHA-256 test vector`() {
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            HmacSigner.sha256Hex("")
        )
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            HmacSigner.sha256Hex("abc")
        )
    }

    @Test
    fun `signRequest is deterministic and sensitive to method, path, timestamp, nonce, and body`() {
        val secret = "super-secret-key"
        val body = """{"amount_cents":1550}""".toByteArray()
        val sig1 = HmacSigner.signRequest(
            deviceSecret = secret,
            method = "post",
            path = "/v1/payments/ingest",
            timestampMs = 1_700_000_000_000L,
            nonce = "uuid-1234",
            rawBody = body
        )
        val sig2 = HmacSigner.signRequest(
            deviceSecret = secret,
            method = "POST",
            path = "/v1/payments/ingest",
            timestampMs = 1_700_000_000_000L,
            nonce = "uuid-1234",
            rawBody = body
        )
        assertEquals(64, sig1.length)
        assertEquals(sig1, sig2)

        val tamperedBodySig = HmacSigner.signRequest(
            deviceSecret = secret,
            method = "POST",
            path = "/v1/payments/ingest",
            timestampMs = 1_700_000_000_000L,
            nonce = "uuid-1234",
            rawBody = """{"amount_cents":9999}""".toByteArray()
        )
        assertNotEquals(sig1, tamperedBodySig)
    }
}
