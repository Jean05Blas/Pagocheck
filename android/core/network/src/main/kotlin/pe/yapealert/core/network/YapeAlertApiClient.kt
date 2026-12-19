package pe.yapealert.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationStrategy
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import pe.yapealert.core.domain.model.RegexConfig
import pe.yapealert.core.domain.model.TenantSettings
import pe.yapealert.core.network.dto.*
import pe.yapealert.core.security.SecureCredentialStore
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

class ApiException(val code: Int, override val message: String) : IOException("HTTP $code: $message")

@Singleton
class YapeAlertApiClient @Inject constructor(
    private val client: OkHttpClient,
    private val json: Json,
    private val credentialStore: SecureCredentialStore
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val explicitNullsJson = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = true
    }

    private fun baseUrl(): String = credentialStore.getServerUrl()

    suspend fun checkHealth(overrideBaseUrl: String? = null): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val targetBase = (overrideBaseUrl ?: baseUrl()).trim().trimEnd('/')
            val readyReq = Request.Builder().url("$targetBase/health/ready").get().build()
            client.newCall(readyReq).execute().use { resp ->
                if (resp.isSuccessful) {
                    return@runCatching resp.body?.string().orEmpty().ifBlank { "OK (ready)" }
                }
                if (resp.code == 404) {
                    val fallbackReq = Request.Builder().url("$targetBase/health").get().build()
                    client.newCall(fallbackReq).execute().use { fb ->
                        if (fb.isSuccessful) return@runCatching fb.body?.string().orEmpty().ifBlank { "OK" }
                        throw ApiException(fb.code, fb.body?.string().orEmpty())
                    }
                }
                throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun getPublicConfig(): Result<PublicConfigResponse> =
        get("/v1/public-config", PublicConfigResponse.serializer())

    suspend fun firebaseLogin(req: FirebaseLoginRequest): Result<FirebaseLoginResponse> =
        post("/v1/auth/owner/firebase-login", req, FirebaseLoginRequest.serializer(), FirebaseLoginResponse.serializer())

    suspend fun firebaseRegister(req: FirebaseRegisterRequest): Result<OwnerRegisterResponse> =
        post("/v1/auth/owner/firebase-register", req, FirebaseRegisterRequest.serializer(), OwnerRegisterResponse.serializer())

    suspend fun registerOwner(req: OwnerRegisterRequest): Result<OwnerRegisterResponse> =
        post("/v1/auth/owner/register", req, OwnerRegisterRequest.serializer(), OwnerRegisterResponse.serializer())

    suspend fun pairWorker(req: WorkerPairRequest): Result<WorkerPairResponse> =
        post("/v1/auth/worker/pair", req, WorkerPairRequest.serializer(), WorkerPairResponse.serializer())

    suspend fun createPairingCode(pin: String): Result<PairingCodeResponse> =
        post("/v1/pairing-codes", PairingCodeRequest(pin), PairingCodeRequest.serializer(), PairingCodeResponse.serializer())

    suspend fun listDevices(): Result<DevicesListResponse> =
        get("/v1/devices", DevicesListResponse.serializer())

    suspend fun updateDevice(
        deviceId: String,
        ownerPin: String,
        req: UpdateDeviceRequest
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = buildJsonObject {
                req.alias?.let { put("alias", it) }
                req.isMuted?.let {
                    put("is_muted", it)
                    if (req.mutedUntil != null) put("muted_until", req.mutedUntil) else put("muted_until", JsonNull)
                }
                req.isPaused?.let {
                    put("is_paused", it)
                    if (req.pausedUntil != null) put("paused_until", req.pausedUntil) else put("paused_until", JsonNull)
                }
            }
            val body = explicitNullsJson.encodeToString(JsonObject.serializer(), payload)
                .toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url("${baseUrl()}/v1/devices/$deviceId")
                .header("X-Owner-Pin", ownerPin)
                .patch(body)
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun revokeDevice(deviceId: String, ownerPin: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url("${baseUrl()}/v1/devices/$deviceId")
                .header("X-Owner-Pin", ownerPin)
                .delete()
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun getSettings(): Result<TenantSettings> =
        get("/v1/tenant/settings", TenantSettingsResponse.serializer()).map { it.settings }

    suspend fun updateSettings(req: UpdateSettingsRequest): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val body = explicitNullsJson.encodeToString(UpdateSettingsRequest.serializer(), req)
                .toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url("${baseUrl()}/v1/tenant/settings")
                .patch(body)
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun fetchRegexRules(sinceVersion: Int): Result<RegexConfig?> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url("${baseUrl()}/v1/regex-rules?since_version=$sinceVersion")
                .get()
                .build()
            client.newCall(request).execute().use { resp ->
                if (resp.code == 304) return@use null
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
                val raw = resp.body?.string() ?: return@use null
                json.decodeFromString(RegexConfig.serializer(), raw)
            }
        }
    }

    suspend fun ingestPayment(req: PaymentIngestRequest): Result<PaymentIngestResponse> =
        post("/v1/payments/ingest", req, PaymentIngestRequest.serializer(), PaymentIngestResponse.serializer())

    suspend fun sendHeartbeat(req: HeartbeatRequest): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val body = json.encodeToString(HeartbeatRequest.serializer(), req).toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url("${baseUrl()}/v1/devices/heartbeat")
                .post(body)
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun updateFcmToken(fcmToken: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val body = json.encodeToString(FcmTokenRequest.serializer(), FcmTokenRequest(fcmToken))
                .toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url("${baseUrl()}/v1/devices/fcm-token")
                .put(body)
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun getTodayPayments(sinceTs: Long): Result<TodayPaymentsResponse> =
        get("/v1/payments/today?since_ts=$sinceTs", TodayPaymentsResponse.serializer())

    suspend fun getOwnerSummary(): Result<OwnerSummaryResponse> =
        get("/v1/payments/summary", OwnerSummaryResponse.serializer())

    private suspend fun <Req, Res> post(
        path: String,
        payload: Req,
        reqSerializer: SerializationStrategy<Req>,
        resDeserializer: DeserializationStrategy<Res>
    ): Result<Res> = withContext(Dispatchers.IO) {
        runCatching {
            val body = json.encodeToString(reqSerializer, payload).toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url("${baseUrl()}$path")
                .post(body)
                .build()
            client.newCall(request).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw ApiException(resp.code, raw)
                json.decodeFromString(resDeserializer, raw)
            }
        }
    }

    private suspend fun <Res> get(
        path: String,
        resDeserializer: DeserializationStrategy<Res>
    ): Result<Res> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url("${baseUrl()}$path")
                .get()
                .build()
            client.newCall(request).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw ApiException(resp.code, raw)
                json.decodeFromString(resDeserializer, raw)
            }
        }
    }
}
