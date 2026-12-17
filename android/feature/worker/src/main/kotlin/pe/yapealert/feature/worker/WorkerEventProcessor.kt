package pe.yapealert.feature.worker

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import pe.yapealert.core.database.dao.ReceivedPaymentDao
import pe.yapealert.core.database.entity.ReceivedPaymentEntity
import pe.yapealert.core.domain.dedup.EventDeduplicator
import pe.yapealert.core.domain.model.OwnerConnectionStatus
import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.RealtimeEvent
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.security.SecureCredentialStore
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class WorkerEventProcessor @Inject constructor(
    private val deduplicator: EventDeduplicator,
    private val receivedPaymentDao: ReceivedPaymentDao,
    private val audioEngine: AudioAnnouncementEngine,
    private val credentialStore: SecureCredentialStore
) {
    private val _ownerStatus = MutableStateFlow(OwnerConnectionStatus.ONLINE)
    val ownerStatus: StateFlow<OwnerConnectionStatus> = _ownerStatus.asStateFlow()

    private val _subscriptionStatus = MutableStateFlow(SubscriptionStatus.ACTIVE)
    val subscriptionStatus: StateFlow<SubscriptionStatus> = _subscriptionStatus.asStateFlow()

    private val _revoked = MutableStateFlow(false)
    val revoked: StateFlow<Boolean> = _revoked.asStateFlow()

    /**
     * Ephemeral in-RAM security codes (never persisted to SQLite, cleared after 30 min).
     */
    private val ephemeralCodes = ConcurrentHashMap<String, Pair<String, Long>>()

    suspend fun processRealtimeEvent(event: RealtimeEvent) {
        when (event) {
            is RealtimeEvent.PaymentNew -> {
                val p = event.payment
                if (!p.securityCode.isNullOrBlank()) {
                    ephemeralCodes[p.id] = p.securityCode!! to System.currentTimeMillis()
                }
                pruneExpiredCodes()
                val firstSeen = deduplicator.shouldAnnounce(event.eventId)
                if (firstSeen) {
                    receivedPaymentDao.upsert(p.toEntity())
                    audioEngine.announcePayment(p)
                }
            }
            is RealtimeEvent.PaymentGroupedSummary -> {
                val firstSeen = deduplicator.shouldAnnounce(event.eventId)
                if (firstSeen) {
                    val synthetic = PaymentEvent(
                        id = event.eventId,
                        provider = event.provider,
                        amountCents = 0L,
                        senderName = "Pagos agrupados",
                        occurredAtMs = event.occurredAtMs,
                        isGroupedSummary = true
                    )
                    receivedPaymentDao.upsert(synthetic.toEntity())
                    audioEngine.announcePayment(synthetic)
                }
            }
            is RealtimeEvent.OwnerStatusChanged -> {
                _ownerStatus.value = event.status
            }
            is RealtimeEvent.SubscriptionStatusChanged -> {
                val previous = _subscriptionStatus.value
                _subscriptionStatus.value = event.status
                if (event.status == SubscriptionStatus.SUSPENDED && previous != SubscriptionStatus.SUSPENDED) {
                    audioEngine.announceSystemNotice(
                        "Servicio pausado por suscripción vencida. Revisar Yape o Plin manualmente."
                    )
                }
            }
            is RealtimeEvent.DeviceRevoked -> {
                val myDeviceId = credentialStore.getDeviceId()
                if (event.deviceId.isBlank() || event.deviceId == myDeviceId) {
                    handleRevocation()
                }
            }
        }
    }

    suspend fun syncVisualPayments(items: List<PaymentEvent>) {
        items.forEach { p ->
            if (!p.securityCode.isNullOrBlank()) {
                ephemeralCodes[p.id] = p.securityCode!! to System.currentTimeMillis()
            }
            // Mark in dedup table so a delayed FCM message for an already synced item does not replay.
            deduplicator.shouldAnnounce(p.id)
        }
        receivedPaymentDao.upsertAll(items.map { it.toEntity() })
    }

    fun getEphemeralSecurityCode(paymentId: String): String? {
        pruneExpiredCodes()
        return ephemeralCodes[paymentId]?.first
    }

    suspend fun handleRevocation() {
        _revoked.value = true
        receivedPaymentDao.clearAll()
        ephemeralCodes.clear()
        credentialStore.clearSession()
    }

    private fun pruneExpiredCodes() {
        val cutoff = System.currentTimeMillis() - 30L * 60L * 1000L
        ephemeralCodes.entries.removeIf { it.value.second < cutoff }
    }

    private fun PaymentEvent.toEntity() = ReceivedPaymentEntity(
        id = id,
        provider = provider.wireValue,
        amountCents = amountCents,
        currency = currency,
        senderName = senderName,
        occurredAtMs = occurredAtMs,
        isGroupedSummary = isGroupedSummary
    )
}
