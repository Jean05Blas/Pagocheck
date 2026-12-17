package pe.yapealert.core.network

import kotlinx.serialization.json.Json
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route
import okio.Buffer
import pe.yapealert.core.network.dto.RefreshRequest
import pe.yapealert.core.network.dto.RefreshResponse
import pe.yapealert.core.security.HmacSigner
import pe.yapealert.core.security.SecureCredentialStore
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Application interceptor that injects the Bearer access token on authenticated routes.
 */
@Singleton
class BearerAuthInterceptor @Inject constructor(
    private val credentialStore: SecureCredentialStore
) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val path = original.url.encodedPath

        if (path in PUBLIC_AUTH_PATHS || path.startsWith("/health")) {
            return chain.proceed(original)
        }

        if (original.header("Authorization") != null) {
            return chain.proceed(original)
        }

        val builder = original.newBuilder()
        credentialStore.getAccessToken()?.let { token ->
            builder.header("Authorization", "Bearer $token")
        }
        return chain.proceed(builder.build())
    }

    private companion object {
        val PUBLIC_AUTH_PATHS = setOf(
            "/v1/auth/owner/register",
            "/v1/auth/worker/pair",
            "/v1/auth/refresh"
        )
    }
}

/**
 * Network interceptor that signs sensitive owner requests on EVERY wire attempt
 * (including retries triggered by [TokenAuthenticator] after a 401 refresh) with a fresh
 * `X-Timestamp` and `X-Nonce`, avoiding stale-timestamp or nonce-replay rejections.
 */
@Singleton
class HmacSigningNetworkInterceptor @Inject constructor(
    private val credentialStore: SecureCredentialStore
) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val path = original.url.encodedPath

        if (!isSensitiveOwnerRoute(path)) {
            return chain.proceed(original)
        }

        val deviceSecret = credentialStore.getDeviceSecret()
        val deviceId = credentialStore.getDeviceId()
        if (deviceSecret.isNullOrBlank() || deviceId.isNullOrBlank()) {
            return chain.proceed(original)
        }

        val rawBody = Buffer().use { buffer ->
            original.body?.writeTo(buffer)
            buffer.readByteArray()
        }
        val timestampMs = System.currentTimeMillis()
        val nonce = UUID.randomUUID().toString()
        val signature = HmacSigner.signRequest(
            deviceSecret = deviceSecret,
            method = original.method,
            path = path,
            timestampMs = timestampMs,
            nonce = nonce,
            rawBody = rawBody
        )

        val signedRequest = original.newBuilder()
            .header("X-Device-Id", deviceId)
            .header("X-Timestamp", timestampMs.toString())
            .header("X-Nonce", nonce)
            .header("X-Signature", signature)
            .build()

        return chain.proceed(signedRequest)
    }

    private fun isSensitiveOwnerRoute(path: String): Boolean {
        if (path == "/v1/payments/ingest" ||
            path == "/v1/pairing-codes" ||
            path == "/v1/tenant/settings"
        ) {
            return true
        }
        if (path.startsWith("/v1/devices/") &&
            path != "/v1/devices/heartbeat" &&
            path != "/v1/devices/fcm-token"
        ) {
            return true
        }
        return false
    }
}

@Singleton
class TokenAuthenticator @Inject constructor(
    private val credentialStore: SecureCredentialStore,
    private val json: Json
) : Authenticator {

    private val lock = Any()
    private val plainClient = OkHttpClient.Builder().build()

    override fun authenticate(route: Route?, response: Response): Request? {
        if (responseCount(response) >= 2) return null
        if (response.request.url.encodedPath.startsWith("/v1/admin")) {
            credentialStore.setEphemeralAdminToken(null)
            return null
        }

        synchronized(lock) {
            val currentAccess = credentialStore.getAccessToken()
            val requestAccess = response.request.header("Authorization")?.removePrefix("Bearer ")?.trim()

            // Another thread already refreshed the token.
            if (!currentAccess.isNullOrBlank() && currentAccess != requestAccess) {
                return response.request.newBuilder()
                    .header("Authorization", "Bearer $currentAccess")
                    .build()
            }

            val refreshToken = credentialStore.getRefreshToken() ?: return null
            val baseUrl = credentialStore.getServerUrl()
            val bodyJson = json.encodeToString(RefreshRequest.serializer(), RefreshRequest(refreshToken))
            val refreshReq = Request.Builder()
                .url("$baseUrl/v1/auth/refresh")
                .post(bodyJson.toRequestBody("application/json".toMediaType()))
                .build()

            val refreshResp = runCatching { plainClient.newCall(refreshReq).execute() }.getOrNull() ?: return null
            refreshResp.use { res ->
                if (!res.isSuccessful) {
                    if (res.code == 401 || res.code == 403) {
                        credentialStore.clearSession()
                    }
                    return null
                }
                val raw = res.body?.string() ?: return null
                val parsed = runCatching { json.decodeFromString(RefreshResponse.serializer(), raw) }.getOrNull()
                    ?: return null
                credentialStore.updateTokens(parsed.accessToken, parsed.refreshToken)
                return response.request.newBuilder()
                    .header("Authorization", "Bearer ${parsed.accessToken}")
                    .build()
            }
        }
    }

    private fun responseCount(response: Response): Int {
        var count = 1
        var prior = response.priorResponse
        while (prior != null) {
            count++
            prior = prior.priorResponse
        }
        return count
    }
}
