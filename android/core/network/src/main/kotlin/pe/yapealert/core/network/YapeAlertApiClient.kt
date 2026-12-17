package pe.yapealert.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.SerializationStrategy
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import pe.yapealert.core.domain.model.RegexConfig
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

    suspend fun registerOwner(req: OwnerRegisterRequest): Result<OwnerRegisterResponse> =
        post("/v1/auth/owner/register", req, OwnerRegisterRequest.serializer(), OwnerRegisterResponse.serializer())

    suspend fun pairWorker(req: WorkerPairRequest): Result<WorkerPairResponse> =
        post("/v1/auth/worker/pair", req, WorkerPairRequest.serializer(), WorkerPairResponse.serializer())

    suspend fun createPairingCode(pin: String): Result<PairingCodeResponse> =
        post("/v1/pairing-codes", PairingCodeRequest(pin), PairingCodeRequest.serializer(), PairingCodeResponse.serializer())

    suspend fun unlockAdmin(adminKey: String): Result<AdminUnlockResponse> =
        post("/v1/auth/admin/unlock", AdminUnlockRequest(adminKey), AdminUnlockRequest.serializer(), AdminUnlockResponse.serializer())

    suspend fun listDevices(): Result<DevicesListResponse> =
        get("/v1/devices", DevicesListResponse.serializer())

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

    suspend fun updateSettings(req: UpdateSettingsRequest): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val body = json.encodeToString(UpdateSettingsRequest.serializer(), req).toRequestBody(jsonMediaType)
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

    // --- Admin Operator endpoints (Bearer admin_token) ---

    suspend fun getAdminOverview(adminToken: String): Result<AdminOverviewResponse> =
        get("/v1/admin/overview", AdminOverviewResponse.serializer(), bearerOverride = adminToken)

    suspend fun updateAdminSubscription(
        adminToken: String,
        tenantId: String,
        req: AdminSubscriptionRequest
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val body = json.encodeToString(AdminSubscriptionRequest.serializer(), req).toRequestBody(jsonMediaType)
            val request = Request.Builder()
                .url("${baseUrl()}/v1/admin/tenants/$tenantId/subscription")
                .header("Authorization", "Bearer $adminToken")
                .post(body)
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw ApiException(resp.code, resp.body?.string().orEmpty())
            }
        }
    }

    suspend fun listAdminRegexRules(adminToken: String): Result<AdminRegexListResponse> =
        get("/v1/admin/regex-rules", AdminRegexListResponse.serializer(), bearerOverride = adminToken)

    suspend fun testAdminRegexRule(
        adminToken: String,
        req: AdminTestRegexRequest
    ): Result<AdminTestRegexResponse> =
        post(
            "/v1/admin/regex-rules/test",
            req,
            AdminTestRegexRequest.serializer(),
            AdminTestRegexResponse.serializer(),
            bearerOverride = adminToken
        )

    suspend fun createAdminRegexRule(
        adminToken: String,
        req: AdminCreateRegexRequest
    ): Result<AdminRegexRuleDto> =
        post(
            "/v1/admin/regex-rules",
            req,
            AdminCreateRegexRequest.serializer(),
            AdminRegexRuleDto.serializer(),
            bearerOverride = adminToken
        )

    suspend fun getAdminAuditLogs(adminToken: String, limit: Int = 50): Result<AdminAuditLogsResponse> =
        get("/v1/admin/audit-logs?limit=$limit", AdminAuditLogsResponse.serializer(), bearerOverride = adminToken)

    private suspend fun <Req, Res> post(
        path: String,
        payload: Req,
        reqSerializer: SerializationStrategy<Req>,
        resDeserializer: DeserializationStrategy<Res>,
        bearerOverride: String? = null
    ): Result<Res> = withContext(Dispatchers.IO) {
        runCatching {
            val body = json.encodeToString(reqSerializer, payload).toRequestBody(jsonMediaType)
            val builder = Request.Builder()
                .url("${baseUrl()}$path")
                .post(body)
            if (!bearerOverride.isNullOrBlank()) {
                builder.header("Authorization", "Bearer $bearerOverride")
            }
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw ApiException(resp.code, raw)
                json.decodeFromString(resDeserializer, raw)
            }
        }
    }

    private suspend fun <Res> get(
        path: String,
        resDeserializer: DeserializationStrategy<Res>,
        bearerOverride: String? = null
    ): Result<Res> = withContext(Dispatchers.IO) {
        runCatching {
            val builder = Request.Builder()
                .url("${baseUrl()}$path")
                .get()
            if (!bearerOverride.isNullOrBlank()) {
                builder.header("Authorization", "Bearer $bearerOverride")
            }
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw ApiException(resp.code, raw)
                json.decodeFromString(resDeserializer, raw)
            }
        }
    }
}
