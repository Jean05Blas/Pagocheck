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
import pe.yapealert.core.network.dto.WorkerDeviceStateDto
import pe.yapealert.core.security.SecureCredentialStore
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

data class WorkerRemoteControlState(
    val alias: String? = null,
    val isMuted: Boolean = false,
    val mutedUntil: String? = null,
    val isPaused: Boolean = false,
    val pausedUntil: String? = null
) {
    fun effectivelyMuted(nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isMuted) return true
        val until = mutedUntil ?: return false
        return runCatching { Instant.parse(until).toEpochMilli() > nowMs }.getOrDefault(false)
    }

    fun effectivelyPaused(nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isPaused) return true
        val until = pausedUntil ?: return false
        return runCatching { Instant.parse(until).toEpochMilli() > nowMs }.getOrDefault(false)
    }
}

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

    private val _remoteControl = MutableStateFlow(WorkerRemoteControlState())
    val remoteControl: StateFlow<WorkerRemoteControlState> = _remoteControl.asStateFlow()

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
                    val control = _remoteControl.value
                    val silenceTts = event.muted ||
                        control.effectivelyMuted() ||
                        control.effectivelyPaused() ||
                        credentialStore.isLocalWorkerMuted()
                    if (!silenceTts) {
                        audioEngine.announcePayment(p)
                    }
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
                    val control = _remoteControl.value
                    val silenceTts = control.effectivelyMuted() ||
                        control.effectivelyPaused() ||
                        credentialStore.isLocalWorkerMuted()
                    if (!silenceTts) {
                        audioEngine.announcePayment(synthetic)
                    }
                }
            }
            is RealtimeEvent.OwnerStatusChanged -> {
                _ownerStatus.value = event.status
            }
            is RealtimeEvent.SubscriptionStatusChanged -> {
                val previous = _subscriptionStatus.value
                _subscriptionStatus.value = event.status
                if (event.status == SubscriptionStatus.SUSPENDED && previous != SubscriptionStatus.SUSPENDED) {
                    if (!credentialStore.isLocalWorkerMuted() && !_remoteControl.value.effectivelyMuted()) {
                        audioEngine.announceSystemNotice(
                            "Servicio en pausa por renovación pendiente. Revisar Yape o Plin manualmente."
                        )
                    }
                }
            }
            is RealtimeEvent.DeviceSettingsChanged -> {
                val myDeviceId = credentialStore.getDeviceId()
                if (event.deviceId.isBlank() || event.deviceId == myDeviceId) {
                    _remoteControl.value = WorkerRemoteControlState(
                        alias = event.alias,
                        isMuted = event.isMuted,
                        mutedUntil = event.mutedUntil,
                        isPaused = event.isPaused,
                        pausedUntil = event.pausedUntil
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

    fun applyRemoteDeviceState(state: WorkerDeviceStateDto?) {
        state ?: return
        _remoteControl.value = WorkerRemoteControlState(
            alias = state.alias,
            isMuted = state.isMuted,
            mutedUntil = state.mutedUntil,
            isPaused = state.isPaused,
            pausedUntil = state.pausedUntil
        )
    }

    suspend fun syncVisualPayments(items: List<PaymentEvent>) {
        items.forEach { p ->
            if (!p.securityCode.isNullOrBlank()) {
                ephemeralCodes[p.id] = p.securityCode!! to System.currentTimeMillis()
            }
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

    fun resetRevokedFlag() {
        _revoked.value = false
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
