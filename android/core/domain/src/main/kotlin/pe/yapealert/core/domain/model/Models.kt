package pe.yapealert.core.domain.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

enum class DeviceRole(val wireValue: String) {
    OWNER_LISTENER("owner_listener"),
    WORKER_SPEAKER("worker_speaker");

    companion object {
        fun fromWire(value: String?): DeviceRole? =
            entries.firstOrNull { it.wireValue == value }
    }
}

enum class PaymentProvider(val wireValue: String, val displayName: String, val spokenName: String) {
    YAPE("yape", "Yape", "Yape"),
    PLIN_BCP("plin_bcp", "Plin BCP", "Plin"),
    PLIN_IBK("plin_ibk", "Plin Interbank", "Plin"),
    PLIN_BBVA("plin_bbva", "Plin BBVA", "Plin"),
    PLIN_SCOTIA("plin_scotia", "Plin Scotiabank", "Plin"),
    PLIN_BANBIF("plin_banbif", "Plin BanBif", "Plin"),
    PLIN_OTHER("plin_other", "Plin", "Plin");

    companion object {
        fun fromWire(value: String?): PaymentProvider =
            entries.firstOrNull { it.wireValue == value } ?: PLIN_OTHER
    }
}

/**
 * Multi-tenant context structured for seamless expansion from single-store pilot
 * to multi-branch / multi-register SaaS.
 */
data class StoreContext(
    val tenantId: String,
    val branchId: String,
    val registerId: String,
    val deviceId: String,
    val businessName: String,
    val role: DeviceRole
)

data class PaymentEvent(
    val id: String,
    val clientEventId: String? = null,
    val provider: PaymentProvider,
    val amountCents: Long,
    val currency: String = "PEN",
    val senderName: String,
    /**
     * 3-digit Yape security code. Must ONLY be rendered visually when owner allows it.
     * NEVER spoken aloud via TTS and NEVER persisted permanently.
     */
    val securityCode: String? = null,
    val occurredAtMs: Long,
    val isGroupedSummary: Boolean = false
)

@Serializable
data class ActiveHoursConfig(
    val enabled: Boolean = false,
    val days: List<Int> = listOf(1, 2, 3, 4, 5, 6, 7),
    @SerialName("start_hhmm") val startHhmm: String = "07:00",
    @SerialName("end_hhmm") val endHhmm: String = "22:00"
)

@Serializable
data class TenantSettings(
    @SerialName("active_hours") val activeHours: ActiveHoursConfig = ActiveHoursConfig(),
    @SerialName("show_security_code") val showSecurityCode: Boolean = false,
    @SerialName("quick_pause_until") val quickPauseUntil: String? = null
)

@Serializable
data class AllowedPackage(
    @SerialName("package_name") val packageName: String,
    val provider: String,
    @SerialName("cert_sha256s") val certSha256s: List<String> = emptyList()
)

@Serializable(with = GroupRefSerializer::class)
sealed interface GroupRef {
    data class Index(val index: Int) : GroupRef
    data class Named(val name: String) : GroupRef
}

object GroupRefSerializer : KSerializer<GroupRef> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("GroupRef", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: GroupRef) {
        when (value) {
            is GroupRef.Index -> encoder.encodeInt(value.index)
            is GroupRef.Named -> encoder.encodeString(value.name)
        }
    }

    override fun deserialize(decoder: Decoder): GroupRef {
        if (decoder is JsonDecoder) {
            val element = decoder.decodeJsonElement()
            if (element is JsonPrimitive) {
                element.intOrNull?.let { return GroupRef.Index(it) }
                return GroupRef.Named(element.content)
            }
        }
        val raw = decoder.decodeString()
        return raw.toIntOrNull()?.let { GroupRef.Index(it) } ?: GroupRef.Named(raw)
    }
}

@Serializable
data class RegexRule(
    val id: String,
    val provider: String,
    @SerialName("package_name") val packageName: String,
    val pattern: String,
    @SerialName("groups_map") val groupsMap: Map<String, GroupRef>,
    val priority: Int = 100
)

@Serializable
data class RegexConfig(
    val version: Int,
    @SerialName("allowed_packages") val allowedPackages: List<AllowedPackage>,
    @SerialName("ignore_patterns") val ignorePatterns: List<String> = emptyList(),
    val rules: List<RegexRule>
)

enum class OwnerConnectionStatus {
    ONLINE,
    VERIFYING,
    OFFLINE
}

enum class SubscriptionStatus(val wireValue: String) {
    ONBOARDING("onboarding"),
    TRIAL("trial"),
    ACTIVE("active"),
    PAST_DUE("past_due"),
    SUSPENDED("suspended");

    companion object {
        fun fromWire(value: String?): SubscriptionStatus =
            entries.firstOrNull { it.wireValue == value } ?: ONBOARDING
    }
}

sealed interface RealtimeEvent {
    val eventId: String?
    val emittedAtMs: Long?

    data class PaymentNew(
        override val eventId: String,
        override val emittedAtMs: Long?,
        val payment: PaymentEvent,
        val muted: Boolean = false
    ) : RealtimeEvent

    data class PaymentGroupedSummary(
        override val eventId: String,
        override val emittedAtMs: Long?,
        val provider: PaymentProvider,
        val occurredAtMs: Long
    ) : RealtimeEvent

    data class OwnerStatusChanged(
        override val eventId: String? = null,
        override val emittedAtMs: Long? = null,
        val status: OwnerConnectionStatus,
        val reason: String? = null
    ) : RealtimeEvent

    data class SubscriptionStatusChanged(
        override val eventId: String? = null,
        override val emittedAtMs: Long? = null,
        val status: SubscriptionStatus,
        val message: String? = null
    ) : RealtimeEvent

    data class DeviceSettingsChanged(
        override val eventId: String? = null,
        override val emittedAtMs: Long? = null,
        val deviceId: String,
        val alias: String? = null,
        val isMuted: Boolean = false,
        val mutedUntil: String? = null,
        val isPaused: Boolean = false,
        val pausedUntil: String? = null
    ) : RealtimeEvent

    data class DeviceRevoked(
        override val eventId: String? = null,
        override val emittedAtMs: Long? = null,
        val deviceId: String
    ) : RealtimeEvent
}
