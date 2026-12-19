package pe.yapealert.feature.worker

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import pe.yapealert.core.database.dao.ReceivedPaymentDao
import pe.yapealert.core.database.entity.ReceivedPaymentEntity
import pe.yapealert.core.domain.model.OwnerConnectionStatus
import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.network.RealtimeWebSocketClient
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.security.SecureCredentialStore
import java.time.LocalDate
import java.time.ZoneId
import javax.inject.Inject

data class WorkerUiState(
    val businessName: String = "",
    val wsConnected: Boolean = false,
    val ownerStatus: OwnerConnectionStatus = OwnerConnectionStatus.ONLINE,
    val subscriptionStatus: SubscriptionStatus = SubscriptionStatus.ACTIVE,
    val audioHealth: AudioHealthState = AudioHealthState(),
    val remoteControl: WorkerRemoteControlState = WorkerRemoteControlState(),
    val localMuted: Boolean = false,
    val todayPayments: List<PaymentEvent> = emptyList(),
    val revoked: Boolean = false
)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class WorkerViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val credentialStore: SecureCredentialStore,
    private val receivedPaymentDao: ReceivedPaymentDao,
    private val audioEngine: AudioAnnouncementEngine,
    private val eventProcessor: WorkerEventProcessor,
    private val wsClient: RealtimeWebSocketClient,
    private val apiClient: YapeAlertApiClient
) : ViewModel() {

    private val startOfDayFlow = MutableStateFlow(computeStartOfTodayMs())

    private val todayEntitiesFlow: Flow<List<ReceivedPaymentEntity>> = startOfDayFlow
        .flatMapLatest { startMs -> receivedPaymentDao.observeToday(startMs) }

    val uiState: StateFlow<WorkerUiState> = combine(
        wsClient.connected,
        eventProcessor.ownerStatus,
        eventProcessor.subscriptionStatus,
        audioEngine.audioHealth,
        todayEntitiesFlow,
        eventProcessor.remoteControl,
        credentialStore.localWorkerMutedFlow,
        eventProcessor.revoked
    ) { values ->
        @Suppress("UNCHECKED_CAST")
        val ws = values[0] as Boolean
        val owner = values[1] as OwnerConnectionStatus
        val sub = values[2] as SubscriptionStatus
        val audio = values[3] as AudioHealthState
        @Suppress("UNCHECKED_CAST")
        val entities = values[4] as List<ReceivedPaymentEntity>
        val remote = values[5] as WorkerRemoteControlState
        val localMuted = values[6] as Boolean
        val revoked = values[7] as Boolean

        WorkerUiState(
            businessName = credentialStore.getStoreContext()?.businessName.orEmpty(),
            wsConnected = ws,
            ownerStatus = owner,
            subscriptionStatus = sub,
            audioHealth = audio,
            remoteControl = remote,
            localMuted = localMuted,
            todayPayments = entities.map { e ->
                PaymentEvent(
                    id = e.id,
                    provider = PaymentProvider.fromWire(e.provider),
                    amountCents = e.amountCents,
                    currency = e.currency,
                    senderName = e.senderName,
                    securityCode = eventProcessor.getEphemeralSecurityCode(e.id),
                    occurredAtMs = e.occurredAtMs,
                    isGroupedSummary = e.isGroupedSummary
                )
            },
            revoked = revoked
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), WorkerUiState())

    init {
        eventProcessor.resetRevokedFlag()
        WorkerForegroundService.start(context)
        refreshToday()
    }

    fun refreshToday() {
        startOfDayFlow.value = computeStartOfTodayMs()
        audioEngine.refreshAudioHealth()
        viewModelScope.launch {
            apiClient.getTodayPayments(sinceTs = 0L).onSuccess { res ->
                eventProcessor.applyRemoteDeviceState(res.deviceState)
                val mapped = res.items.map { item ->
                    PaymentEvent(
                        id = item.id,
                        provider = PaymentProvider.fromWire(item.provider),
                        amountCents = item.amountCents,
                        currency = item.currency,
                        senderName = item.senderName,
                        securityCode = item.securityCode,
                        occurredAtMs = item.occurredAtMs,
                        isGroupedSummary = item.isGroupedSummary
                    )
                }
                eventProcessor.syncVisualPayments(mapped)
            }
        }
    }

    fun toggleLocalMute() {
        credentialStore.setLocalWorkerMuted(!credentialStore.isLocalWorkerMuted())
    }

    fun testSound() {
        audioEngine.playTestSound()
    }

    fun repeatLatestPayment() {
        val latest = uiState.value.todayPayments.firstOrNull() ?: return
        audioEngine.announcePayment(latest)
    }

    fun disconnectWorker() {
        WorkerForegroundService.stop(context)
        credentialStore.clearSession()
        viewModelScope.launch(NonCancellable) {
            receivedPaymentDao.clearAll()
        }
    }

    private fun computeStartOfTodayMs(): Long {
        val lima = ZoneId.of("America/Lima")
        return LocalDate.now(lima).atStartOfDay(lima).toInstant().toEpochMilli()
    }
}
