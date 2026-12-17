package pe.yapealert.core.network.dto

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import pe.yapealert.core.domain.model.ActiveHoursConfig

@Serializable
data class OwnerRegisterRequest(
    @SerialName("business_name") val businessName: String,
    @SerialName("owner_phone") val ownerPhone: String,
    val pin: String,
    @SerialName("device_name") val deviceName: String,
    @SerialName("android_id_hash") val androidIdHash: String,
    @SerialName("invite_code") val inviteCode: String? = null
)

@Serializable
data class AdminUnlockRequest(
    @SerialName("admin_key") val adminKey: String
)

@Serializable
data class AdminUnlockResponse(
    @SerialName("admin_authorized") val adminAuthorized: Boolean = false,
    @SerialName("admin_token") val adminToken: String
)

@Serializable
data class AdminOverviewSummaryDto(
    @SerialName("total_tenants") val totalTenants: Int = 0,
    @SerialName("online_count") val onlineCount: Int = 0,
    @SerialName("verifying_count") val verifyingCount: Int = 0,
    @SerialName("offline_count") val offlineCount: Int = 0,
    @SerialName("active_trials") val activeTrials: Int = 0,
    @SerialName("past_due_count") val pastDueCount: Int = 0,
    @SerialName("suspended_count") val suspendedCount: Int = 0
)

@Serializable
data class AdminHeartbeatDto(
    val status: String = "unknown",
    @SerialName("nls_connected") val nlsConnected: Boolean = false,
    @SerialName("battery_pct") val batteryPct: Int? = null,
    @SerialName("network_type") val networkType: String? = null,
    @SerialName("last_seen_at") val lastSeenAt: String? = null
)

@Serializable
data class AdminLastPaymentDto(
    val id: String = "",
    @SerialName("amount_cents") val amountCents: Long = 0L,
    val currency: String = "PEN",
    val provider: String = "yape",
    @SerialName("sender_name") val senderName: String = "",
    @SerialName("occurred_at_ms") val occurredAtMs: Long = 0L,
    val status: String = ""
)

@Serializable
data class AdminTenantOverviewDto(
    val id: String,
    @SerialName("business_name") val businessName: String,
    @SerialName("owner_phone") val ownerPhone: String,
    @SerialName("subscription_status") val subscriptionStatus: String,
    @SerialName("trial_ends_at") val trialEndsAt: String? = null,
    @SerialName("period_end") val periodEnd: String? = null,
    val heartbeat: AdminHeartbeatDto = AdminHeartbeatDto(),
    @SerialName("last_payment") val lastPayment: AdminLastPaymentDto? = null
)

@Serializable
data class AdminOverviewResponse(
    val summary: AdminOverviewSummaryDto = AdminOverviewSummaryDto(),
    val tenants: List<AdminTenantOverviewDto> = emptyList()
)

@Serializable
data class AdminSubscriptionRequest(
    val action: String,
    val days: Int? = null,
    @SerialName("payment_ref") val paymentRef: String? = null,
    val notes: String? = null
)

@Serializable
data class AdminRegexRuleDto(
    val id: String,
    val version: Int = 1,
    val provider: String,
    @SerialName("package_name") val packageName: String,
    val pattern: String,
    val priority: Int = 100,
    @SerialName("is_active") val isActive: Boolean = true
)

@Serializable
data class AdminRegexListResponse(
    val version: Int = 1,
    val rules: List<AdminRegexRuleDto> = emptyList()
)

@Serializable
data class AdminCreateRegexRequest(
    val provider: String,
    @SerialName("package_name") val packageName: String,
    val pattern: String,
    @SerialName("groups_map") val groupsMap: Map<String, String> = mapOf(
        "sender" to "sender",
        "amount" to "amount",
        "security_code" to "security_code"
    ),
    val priority: Int = 50,
    @SerialName("is_active") val isActive: Boolean = true
)

@Serializable
data class AdminTestRegexRequest(
    val pattern: String,
    val text: String
)

@Serializable
data class AdminTestRegexResponse(
    val matched: Boolean = false,
    @SerialName("amount_cents") val amountCents: Long? = null,
    @SerialName("sender_name") val senderName: String? = null,
    @SerialName("security_code") val securityCode: String? = null,
    @SerialName("is_grouped_summary") val isGroupedSummary: Boolean = false,
    val error: String? = null
)

@Serializable
data class AdminAuditLogItemDto(
    val id: Long = 0L,
    @SerialName("tenant_id") val tenantId: String? = null,
    @SerialName("business_name") val businessName: String? = null,
    @SerialName("actor_type") val actorType: String = "",
    @SerialName("actor_id") val actorId: String = "",
    val action: String = "",
    @SerialName("created_at") val createdAt: String = ""
)

@Serializable
data class AdminAuditLogsResponse(
    val items: List<AdminAuditLogItemDto> = emptyList()
)

@Serializable
data class OwnerRegisterResponse(
    @SerialName("tenant_id") val tenantId: String,
    @SerialName("branch_id") val branchId: String,
    @SerialName("register_id") val registerId: String,
    @SerialName("device_id") val deviceId: String,
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("device_secret") val deviceSecret: String
)

@Serializable
data class RefreshRequest(
    @SerialName("refresh_token") val refreshToken: String
)

@Serializable
data class RefreshResponse(
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String
)

@Serializable
data class PairingCodeRequest(
    val pin: String
)

@Serializable
data class PairingCodeResponse(
    val code: String,
    @SerialName("qr_payload") val qrPayload: String,
    @SerialName("expires_at") val expiresAt: String
)

@Serializable
data class WorkerPairRequest(
    val code: String,
    @SerialName("device_name") val deviceName: String,
    @SerialName("android_id_hash") val androidIdHash: String
)

@Serializable
data class WorkerPairResponse(
    @SerialName("tenant_id") val tenantId: String,
    @SerialName("branch_id") val branchId: String,
    @SerialName("register_id") val registerId: String,
    @SerialName("device_id") val deviceId: String,
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("business_name") val businessName: String
)

@Serializable
data class DeviceInfoDto(
    val id: String,
    val role: String,
    @SerialName("device_name") val deviceName: String,
    @SerialName("last_seen_at") val lastSeenAt: String? = null,
    @SerialName("is_revoked") val isRevoked: Boolean = false
)

@Serializable
data class DevicesListResponse(
    val devices: List<DeviceInfoDto> = emptyList()
)

@Serializable
data class UpdateSettingsRequest(
    val pin: String,
    @SerialName("active_hours") val activeHours: ActiveHoursConfig,
    @SerialName("show_security_code") val showSecurityCode: Boolean,
    @SerialName("quick_pause_until") val quickPauseUntil: String? = null
)

@Serializable
data class PaymentIngestRequest(
    @SerialName("client_event_id") val clientEventId: String,
    @SerialName("notification_key_hash") val notificationKeyHash: String,
    @SerialName("text_hash") val textHash: String,
    @SerialName("content_fingerprint") val contentFingerprint: String,
    val provider: String,
    @SerialName("amount_cents") val amountCents: Long,
    val currency: String = "PEN",
    @SerialName("sender_name") val senderName: String,
    @SerialName("security_code") val securityCode: String? = null,
    @SerialName("occurred_at_ms") val occurredAtMs: Long,
    @SerialName("is_grouped_summary") val isGroupedSummary: Boolean = false
)

@Serializable
data class PaymentIngestResponse(
    @SerialName("payment_id") val paymentId: String? = null,
    val status: String,
    val relayed: Boolean = false,
    val reason: String? = null
)

@Serializable
data class HeartbeatRequest(
    @SerialName("battery_pct") val batteryPct: Int,
    @SerialName("network_type") val networkType: String,
    @SerialName("nls_connected") val nlsConnected: Boolean,
    @SerialName("volume_zero") val volumeZero: Boolean? = null,
    @SerialName("bt_connected") val btConnected: Boolean? = null
)

@Serializable
data class FcmTokenRequest(
    @SerialName("fcm_token") val fcmToken: String
)

@Serializable
data class PaymentItemDto(
    val id: String,
    val provider: String,
    @SerialName("amount_cents") val amountCents: Long,
    val currency: String = "PEN",
    @SerialName("sender_name") val senderName: String,
    @SerialName("security_code") val securityCode: String? = null,
    @SerialName("occurred_at_ms") val occurredAtMs: Long,
    @SerialName("is_grouped_summary") val isGroupedSummary: Boolean = false
)

@Serializable
data class TodayPaymentsResponse(
    val items: List<PaymentItemDto> = emptyList()
)

@Serializable
data class OwnerSummaryResponse(
    @SerialName("today_cents") val todayCents: Long = 0L,
    @SerialName("yesterday_cents") val yesterdayCents: Long = 0L,
    @SerialName("last_7_days_cents") val last7DaysCents: Long = 0L,
    @SerialName("trial_ends_at") val trialEndsAt: String? = null,
    @SerialName("subscription_status") val subscriptionStatus: String = "onboarding",
    @SerialName("recent_payments") val recentPayments: List<PaymentItemDto> = emptyList()
)

@Serializable
data class WsFrameDto(
    val type: String,
    @SerialName("event_id") val eventId: String? = null,
    @SerialName("emitted_at") val emittedAt: Long? = null,
    val data: JsonObject
)
