package pe.yapealert.core.network.dto

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import pe.yapealert.core.domain.model.ActiveHoursConfig
import pe.yapealert.core.domain.model.TenantSettings

@Serializable
data class PublicConfigResponse(
    val brand: String = "PagoAlert",
    @SerialName("invite_code_required") val inviteCodeRequired: Boolean = false,
    @SerialName("terms_version") val termsVersion: String = "2026-12-v1"
)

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
data class OwnerRegisterResponse(
    @SerialName("tenant_id") val tenantId: String,
    @SerialName("branch_id") val branchId: String,
    @SerialName("register_id") val registerId: String,
    @SerialName("device_id") val deviceId: String,
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("device_secret") val deviceSecret: String,
    @SerialName("business_name") val businessName: String? = null,
    val settings: TenantSettings? = null
)

@Serializable
data class FirebaseLoginRequest(
    @SerialName("id_token") val idToken: String,
    @SerialName("client_type") val clientType: String = "android",
    @SerialName("device_name") val deviceName: String? = null,
    @SerialName("android_id_hash") val androidIdHash: String? = null,
    @SerialName("replace_listener") val replaceListener: Boolean = true
)

@Serializable
data class FirebaseLoginResponse(
    @SerialName("needs_onboarding") val needsOnboarding: Boolean = false,
    val email: String? = null,
    @SerialName("display_name") val displayName: String? = null,
    val provider: String? = null,
    @SerialName("tenant_id") val tenantId: String? = null,
    @SerialName("branch_id") val branchId: String? = null,
    @SerialName("register_id") val registerId: String? = null,
    @SerialName("device_id") val deviceId: String? = null,
    @SerialName("business_name") val businessName: String? = null,
    @SerialName("access_token") val accessToken: String? = null,
    @SerialName("refresh_token") val refreshToken: String? = null,
    @SerialName("device_secret") val deviceSecret: String? = null,
    val settings: TenantSettings? = null
)

@Serializable
data class FirebaseRegisterRequest(
    @SerialName("id_token") val idToken: String,
    @SerialName("business_name") val businessName: String,
    @SerialName("owner_phone") val ownerPhone: String,
    val pin: String,
    @SerialName("invite_code") val inviteCode: String? = null,
    @SerialName("client_type") val clientType: String = "android",
    @SerialName("device_name") val deviceName: String,
    @SerialName("android_id_hash") val androidIdHash: String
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
data class DeviceHeartbeatDto(
    val status: String = "unknown",
    @SerialName("battery_pct") val batteryPct: Int? = null,
    @SerialName("volume_zero") val volumeZero: Boolean? = null,
    @SerialName("bt_connected") val btConnected: Boolean? = null,
    @SerialName("last_heartbeat_at") val lastHeartbeatAt: String? = null
)

@Serializable
data class DeviceInfoDto(
    val id: String,
    val role: String,
    @SerialName("device_name") val deviceName: String,
    val alias: String? = null,
    @SerialName("is_muted") val isMuted: Boolean = false,
    @SerialName("muted_until") val mutedUntil: String? = null,
    @SerialName("is_paused") val isPaused: Boolean = false,
    @SerialName("paused_until") val pausedUntil: String? = null,
    @SerialName("last_seen_at") val lastSeenAt: String? = null,
    @SerialName("is_revoked") val isRevoked: Boolean = false,
    val heartbeat: DeviceHeartbeatDto? = null
) {
    fun effectivelyMuted(nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isMuted) return true
        val until = mutedUntil ?: return false
        return runCatching { java.time.Instant.parse(until).toEpochMilli() > nowMs }.getOrDefault(false)
    }

    fun effectivelyPaused(nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isPaused) return true
        val until = pausedUntil ?: return false
        return runCatching { java.time.Instant.parse(until).toEpochMilli() > nowMs }.getOrDefault(false)
    }
}

@Serializable
data class TenantSettingsResponse(
    val settings: TenantSettings
)

@Serializable
data class DevicesListResponse(
    val devices: List<DeviceInfoDto> = emptyList()
)

@Serializable
data class UpdateDeviceRequest(
    val alias: String? = null,
    @SerialName("is_muted") val isMuted: Boolean? = null,
    @SerialName("muted_until") val mutedUntil: String? = null,
    @SerialName("is_paused") val isPaused: Boolean? = null,
    @SerialName("paused_until") val pausedUntil: String? = null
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
data class WorkerDeviceStateDto(
    val alias: String? = null,
    @SerialName("is_muted") val isMuted: Boolean = false,
    @SerialName("muted_until") val mutedUntil: String? = null,
    @SerialName("is_paused") val isPaused: Boolean = false,
    @SerialName("paused_until") val pausedUntil: String? = null
)

@Serializable
data class TodayPaymentsResponse(
    val items: List<PaymentItemDto> = emptyList(),
    @SerialName("device_state") val deviceState: WorkerDeviceStateDto? = null
)

@Serializable
data class OwnerSummaryResponse(
    @SerialName("today_cents") val todayCents: Long = 0L,
    @SerialName("yesterday_cents") val yesterdayCents: Long = 0L,
    @SerialName("last_7_days_cents") val last7DaysCents: Long = 0L,
    @SerialName("trial_ends_at") val trialEndsAt: String? = null,
    @SerialName("subscription_status") val subscriptionStatus: String = "onboarding",
    val settings: TenantSettings? = null,
    @SerialName("recent_payments") val recentPayments: List<PaymentItemDto> = emptyList()
)

@Serializable
data class WsFrameDto(
    val type: String,
    @SerialName("event_id") val eventId: String? = null,
    @SerialName("emitted_at") val emittedAt: Long? = null,
    val data: JsonObject
)
