package pe.yapealert.feature.owner

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.auth.FirebaseAuth
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import pe.yapealert.core.database.dao.PendingPaymentDao
import pe.yapealert.core.database.entity.PendingPaymentEntity
import pe.yapealert.core.domain.model.ActiveHoursConfig
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.domain.model.TenantSettings
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.*
import pe.yapealert.core.security.SecureCredentialStore
import pe.yapealert.core.ui.FriendlyErrorMapper
import pe.yapealert.feature.onboarding.OemHealthChecker
import pe.yapealert.feature.onboarding.OwnerHealthSnapshot
import java.time.Instant
import javax.inject.Inject

data class OwnerUiState(
    val businessName: String = "",
    val health: OwnerHealthSnapshot,
    val summary: OwnerSummaryResponse = OwnerSummaryResponse(),
    val settings: TenantSettings = TenantSettings(),
    val hideAmounts: Boolean = false,
    val pendingOutboxCount: Int = 0,
    val recentLocalCaptures: List<PendingPaymentEntity> = emptyList(),
    val devices: List<DeviceInfoDto> = emptyList(),
    val pairingCode: PairingCodeResponse? = null,
    val serverUrl: String = "",
    val serverTestStatus: String? = null,
    val serverTestOk: Boolean? = null,
    val isTestingServer: Boolean = false,
    val error: String? = null,
    val infoBanner: String? = null
)

@HiltViewModel
class OwnerViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val credentialStore: SecureCredentialStore,
    private val apiClient: YapeAlertApiClient,
    private val pendingPaymentDao: PendingPaymentDao
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        OwnerUiState(
            businessName = credentialStore.getStoreContext()?.businessName.orEmpty(),
            health = OemHealthChecker.getSnapshot(context),
            settings = credentialStore.getTenantSettings(),
            serverUrl = credentialStore.getServerUrl()
        )
    )
    val uiState: StateFlow<OwnerUiState> = _uiState.asStateFlow()

    init {
        OwnerForegroundService.start(context)
        refreshAll()
        viewModelScope.launch {
            pendingPaymentDao.observePendingCount().collect { count ->
                _uiState.update { it.copy(pendingOutboxCount = count) }
            }
        }
        viewModelScope.launch {
            pendingPaymentDao.observeRecent(20).collect { list ->
                _uiState.update { it.copy(recentLocalCaptures = list) }
            }
        }
        viewModelScope.launch {
            credentialStore.settingsFlow.collect { s ->
                _uiState.update { it.copy(settings = s) }
            }
        }
        viewModelScope.launch {
            credentialStore.serverUrlFlow.collect { url ->
                _uiState.update { it.copy(serverUrl = url) }
            }
        }
    }

    fun refreshHealth() {
        _uiState.update { it.copy(health = OemHealthChecker.getSnapshot(context)) }
    }

    fun refreshAll() {
        refreshHealth()
        viewModelScope.launch {
            apiClient.getOwnerSummary().onSuccess { sum ->
                _uiState.update { it.copy(summary = sum) }
                sum.settings?.let { credentialStore.saveTenantSettings(it) }
            }
            apiClient.getSettings().onSuccess { s ->
                credentialStore.saveTenantSettings(s)
            }
            apiClient.listDevices().onSuccess { res ->
                _uiState.update { it.copy(devices = res.devices) }
            }
        }
    }

    fun toggleHideAmounts() {
        _uiState.update { it.copy(hideAmounts = !it.hideAmounts) }
    }

    private fun checkPinPrecondition(pin: String): Boolean {
        if (pin.length != 4 || !pin.all { it.isDigit() }) {
            _uiState.update { it.copy(error = "El PIN debe tener 4 dígitos.") }
            return false
        }
        if (credentialStore.hasLocalPin() && !credentialStore.verifyLocalPin(pin)) {
            _uiState.update { it.copy(error = "PIN incorrecto.") }
            return false
        }
        return true
    }

    fun generatePairingCode(pin: String) {
        if (!checkPinPrecondition(pin)) return
        viewModelScope.launch {
            apiClient.createPairingCode(pin)
                .onSuccess { res -> _uiState.update { it.copy(pairingCode = res, error = null) } }
                .onFailure { err -> _uiState.update { it.copy(error = FriendlyErrorMapper.toSpanish(err.message)) } }
        }
    }

    fun dismissPairingCode() {
        _uiState.update { it.copy(pairingCode = null) }
    }

    fun updateWorkerAlias(deviceId: String, alias: String, pin: String) {
        if (!checkPinPrecondition(pin)) return
        viewModelScope.launch {
            apiClient.updateDevice(deviceId, pin, UpdateDeviceRequest(alias = alias.trim()))
                .onSuccess {
                    _uiState.update { it.copy(infoBanner = "Nombre de caja actualizado.", error = null) }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = FriendlyErrorMapper.toSpanish(err.message)) }
                }
        }
    }

    fun toggleWorkerMuted(device: DeviceInfoDto, pin: String) {
        if (!checkPinPrecondition(pin)) return
        val nextMuted = !device.effectivelyMuted()
        viewModelScope.launch {
            apiClient.updateDevice(
                device.id,
                pin,
                UpdateDeviceRequest(isMuted = nextMuted, mutedUntil = null)
            )
                .onSuccess {
                    _uiState.update {
                        it.copy(
                            infoBanner = if (nextMuted) "Equipo silenciado (solo voz y avisos push)." else "Audio activado en el equipo.",
                            error = null
                        )
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = FriendlyErrorMapper.toSpanish(err.message)) }
                }
        }
    }

    fun toggleWorkerPaused(device: DeviceInfoDto, pin: String) {
        if (!checkPinPrecondition(pin)) return
        val nextPaused = !device.effectivelyPaused()
        viewModelScope.launch {
            apiClient.updateDevice(
                device.id,
                pin,
                UpdateDeviceRequest(isPaused = nextPaused, pausedUntil = null)
            )
                .onSuccess {
                    _uiState.update {
                        it.copy(
                            infoBanner = if (nextPaused) "Equipo pausado: no recibirá nuevas alertas." else "Alertas reanudadas en el equipo.",
                            error = null
                        )
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = FriendlyErrorMapper.toSpanish(err.message)) }
                }
        }
    }

    fun revokeWorker(deviceId: String, pin: String) {
        if (!checkPinPrecondition(pin)) return
        viewModelScope.launch {
            apiClient.revokeDevice(deviceId, pin)
                .onSuccess {
                    _uiState.update { it.copy(infoBanner = "Equipo desconectado del negocio.", error = null) }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = FriendlyErrorMapper.toSpanish(err.message)) }
                }
        }
    }

    fun toggleQuickPause1Hour(pin: String) {
        val current = _uiState.value.settings
        val pausedNow = !current.quickPauseUntil.isNullOrBlank() &&
            runCatching { Instant.parse(current.quickPauseUntil).isAfter(Instant.now()) }.getOrDefault(false)
        val nextPause = if (pausedNow) null else Instant.now().plusSeconds(3600).toString()
        saveSettings(current.copy(quickPauseUntil = nextPause), pin)
    }

    fun toggleShowSecurityCode(enabled: Boolean, pin: String) {
        val current = _uiState.value.settings
        saveSettings(current.copy(showSecurityCode = enabled), pin)
    }

    fun saveActiveHours(hours: ActiveHoursConfig, pin: String) {
        val current = _uiState.value.settings
        saveSettings(current.copy(activeHours = hours), pin)
    }

    private fun saveSettings(updated: TenantSettings, pin: String) {
        if (!checkPinPrecondition(pin)) return
        viewModelScope.launch {
            val req = UpdateSettingsRequest(
                pin = pin,
                activeHours = updated.activeHours,
                showSecurityCode = updated.showSecurityCode,
                quickPauseUntil = updated.quickPauseUntil
            )
            apiClient.updateSettings(req)
                .onSuccess {
                    credentialStore.saveTenantSettings(updated)
                    _uiState.update { it.copy(infoBanner = "Configuración guardada.", error = null) }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = FriendlyErrorMapper.toSpanish(err.message)) }
                }
        }
    }

    // --- Hidden 7-tap Technical Server Config ---

    fun clearServerTestStatus() {
        _uiState.update { it.copy(serverTestStatus = null, serverTestOk = null) }
    }

    fun testServerConnection(url: String) {
        val trimmed = url.trim().trimEnd('/')
        if (trimmed.isBlank()) return
        val normalized = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else {
            "https://$trimmed"
        }
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isTestingServer = true,
                    serverTestStatus = "Probando $normalized/health/ready...",
                    serverTestOk = null
                )
            }
            apiClient.checkHealth(normalized)
                .onSuccess { msg ->
                    credentialStore.saveServerUrl(normalized)
                    _uiState.update {
                        it.copy(
                            isTestingServer = false,
                            serverTestOk = true,
                            serverTestStatus = "Conectado: $msg"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isTestingServer = false,
                            serverTestOk = false,
                            serverTestStatus = "Error: ${FriendlyErrorMapper.toSpanish(err.message)}"
                        )
                    }
                }
        }
    }

    fun saveServerUrl(url: String) {
        if (url.isNotBlank()) credentialStore.saveServerUrl(url)
    }

    fun logoutOwner() {
        OwnerForegroundService.stop(context)
        runCatching { FirebaseAuth.getInstance().signOut() }
        credentialStore.clearSession()
    }

    fun showError(message: String) {
        _uiState.update { it.copy(error = message) }
    }

    fun clearMessages() {
        _uiState.update { it.copy(error = null, infoBanner = null) }
    }

    fun subscriptionBanner(): String? {
        return when (SubscriptionStatus.fromWire(_uiState.value.summary.subscriptionStatus)) {
            SubscriptionStatus.PAST_DUE -> "Plan por renovar (periodo de gracia). Renueva para evitar cortes."
            SubscriptionStatus.SUSPENDED -> "Servicio en pausa por renovación pendiente. Tus cobros no se están enviando a las cajas."
            else -> null
        }
    }
}
