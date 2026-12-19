package pe.yapealert.feature.worker

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import pe.yapealert.core.domain.model.DeviceRole
import pe.yapealert.core.domain.model.OwnerConnectionStatus
import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.RealtimeEvent
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.security.SecureCredentialStore
import javax.inject.Inject

/**
 * Receives FCM High-Priority DATA-ONLY payloads when Doze or OEM killers freeze the WebSocket.
 */
@AndroidEntryPoint
class WorkerFcmService : FirebaseMessagingService() {

    @Inject lateinit var credentialStore: SecureCredentialStore
    @Inject lateinit var apiClient: YapeAlertApiClient
    @Inject lateinit var eventProcessor: WorkerEventProcessor

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        if (credentialStore.getStoreContext() != null) {
            scope.launch {
                apiClient.updateFcmToken(token)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val session = credentialStore.getStoreContext() ?: return
        if (session.role != DeviceRole.WORKER_SPEAKER) return

        val data = message.data
        val type = data["type"] ?: return
        val eventId = data["event_id"] ?: data["id"].orEmpty()

        val mapped: RealtimeEvent? = when (type) {
            "payment.new" -> {
                val amountCents = data["amount_cents"]?.toLongOrNull() ?: return
                val occurredAtMs = data["occurred_at_ms"]?.toLongOrNull() ?: System.currentTimeMillis()
                val muted = data["muted"]?.equals("true", ignoreCase = true) == true
                RealtimeEvent.PaymentNew(
                    eventId = eventId,
                    emittedAtMs = data["emitted_at"]?.toLongOrNull(),
                    payment = PaymentEvent(
                        id = eventId,
                        provider = PaymentProvider.fromWire(data["provider"]),
                        amountCents = amountCents,
                        senderName = data["sender_name"].orEmpty().ifBlank { "Cliente" },
                        securityCode = data["security_code"],
                        occurredAtMs = occurredAtMs,
                        isGroupedSummary = false
                    ),
                    muted = muted
                )
            }
            "payment.grouped_summary" -> RealtimeEvent.PaymentGroupedSummary(
                eventId = eventId,
                emittedAtMs = data["emitted_at"]?.toLongOrNull(),
                provider = PaymentProvider.fromWire(data["provider"]),
                occurredAtMs = data["occurred_at_ms"]?.toLongOrNull() ?: System.currentTimeMillis()
            )
            "owner.status" -> {
                val status = when (data["status"]?.lowercase()) {
                    "online" -> OwnerConnectionStatus.ONLINE
                    "verifying" -> OwnerConnectionStatus.VERIFYING
                    else -> OwnerConnectionStatus.OFFLINE
                }
                RealtimeEvent.OwnerStatusChanged(eventId = eventId, status = status, reason = data["reason"])
            }
            "subscription.status" -> RealtimeEvent.SubscriptionStatusChanged(
                eventId = eventId,
                status = SubscriptionStatus.fromWire(data["status"]),
                message = data["message"]
            )
            "device.settings" -> RealtimeEvent.DeviceSettingsChanged(
                eventId = eventId,
                deviceId = data["device_id"].orEmpty(),
                alias = data["alias"],
                isMuted = data["is_muted"]?.equals("true", ignoreCase = true) == true,
                mutedUntil = data["muted_until"],
                isPaused = data["is_paused"]?.equals("true", ignoreCase = true) == true,
                pausedUntil = data["paused_until"]
            )
            "device.revoked" -> RealtimeEvent.DeviceRevoked(
                eventId = eventId,
                deviceId = data["device_id"].orEmpty()
            )
            else -> null
        }

        if (mapped != null) {
            scope.launch {
                eventProcessor.processRealtimeEvent(mapped)
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
    }
}
