package pe.yapealert.feature.owner

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import pe.yapealert.core.database.dao.PendingPaymentDao
import pe.yapealert.core.database.entity.PendingPaymentEntity
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.domain.model.TenantSettings
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.*
import pe.yapealert.core.security.SecureCredentialStore
import pe.yapealert.feature.onboarding.OemHealthChecker
import pe.yapealert.feature.onboarding.OwnerHealthSnapshot
import java.time.Instant
import javax.inject.Inject

data class AdminPanelState(
    val unlocked: Boolean = false,
    val loading: Boolean = false,
    val overview: AdminOverviewResponse = AdminOverviewResponse(),
    val regexRules: AdminRegexListResponse = AdminRegexListResponse(),
    val regexTestResult: AdminTestRegexResponse? = null,
    val auditLogs: List<AdminAuditLogItemDto> = emptyList()
)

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
    val admin: AdminPanelState = AdminPanelState(),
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
            pendingPaymentDao.observeRecent(15).collect { list ->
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
            }
            apiClient.listDevices().onSuccess { res ->
                _uiState.update { it.copy(devices = res.devices) }
            }
        }
        if (_uiState.value.admin.unlocked) {
            refreshAdminData()
        }
    }

    fun toggleHideAmounts() {
        _uiState.update { it.copy(hideAmounts = !it.hideAmounts) }
    }

    fun generatePairingCode(pin: String) {
        if (!credentialStore.verifyLocalPin(pin)) {
            _uiState.update { it.copy(error = "PIN incorrecto") }
            return
        }
        viewModelScope.launch {
            apiClient.createPairingCode(pin)
                .onSuccess { res -> _uiState.update { it.copy(pairingCode = res, error = null) } }
                .onFailure { err -> _uiState.update { it.copy(error = err.message) } }
        }
    }

    fun dismissPairingCode() {
        _uiState.update { it.copy(pairingCode = null) }
    }

    fun revokeWorker(deviceId: String, pin: String) {
        if (!credentialStore.verifyLocalPin(pin)) {
            _uiState.update { it.copy(error = "PIN incorrecto") }
            return
        }
        viewModelScope.launch {
            apiClient.revokeDevice(deviceId, pin)
                .onSuccess {
                    _uiState.update { it.copy(infoBanner = "Trabajador revocado", error = null) }
                    refreshAll()
                }
                .onFailure { err -> _uiState.update { it.copy(error = err.message) } }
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

    fun toggleActiveHours(enabled: Boolean, pin: String) {
        val current = _uiState.value.settings
        saveSettings(current.copy(activeHours = current.activeHours.copy(enabled = enabled)), pin)
    }

    private fun saveSettings(updated: TenantSettings, pin: String) {
        if (!credentialStore.verifyLocalPin(pin)) {
            _uiState.update { it.copy(error = "PIN incorrecto") }
            return
        }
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
                    _uiState.update { it.copy(infoBanner = "Configuración guardada", error = null) }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = err.message ?: "Error guardando ajustes") }
                }
        }
    }

    // --- Remote Server Config ---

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
                            serverTestStatus = "Error: ${err.message}"
                        )
                    }
                }
        }
    }

    fun saveServerUrl(url: String) {
        if (url.isNotBlank()) credentialStore.saveServerUrl(url)
    }

    // --- Integrated Admin Operator Module ---

    fun unlockAdmin(adminKey: String) {
        if (adminKey.isBlank()) {
            _uiState.update { it.copy(error = "Ingresa la Admin Key") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(admin = it.admin.copy(loading = true)) }
            apiClient.unlockAdmin(adminKey.trim())
                .onSuccess { res ->
                    credentialStore.setEphemeralAdminToken(res.adminToken)
                    _uiState.update {
                        it.copy(
                            admin = it.admin.copy(unlocked = true, loading = false),
                            infoBanner = "Modo Admin habilitado",
                            error = null
                        )
                    }
                    refreshAdminData()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            admin = it.admin.copy(loading = false),
                            error = err.message ?: "Admin Key inválida"
                        )
                    }
                }
        }
    }

    fun lockAdmin() {
        credentialStore.setEphemeralAdminToken(null)
        _uiState.update { it.copy(admin = AdminPanelState()) }
    }

    fun refreshAdminData() {
        val token = credentialStore.getEphemeralAdminToken() ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(admin = it.admin.copy(loading = true)) }
            apiClient.getAdminOverview(token).onSuccess { ov ->
                _uiState.update { it.copy(admin = it.admin.copy(overview = ov)) }
            }
            apiClient.listAdminRegexRules(token).onSuccess { rx ->
                _uiState.update { it.copy(admin = it.admin.copy(regexRules = rx)) }
            }
            apiClient.getAdminAuditLogs(token, limit = 40).onSuccess { logs ->
                _uiState.update { it.copy(admin = it.admin.copy(auditLogs = logs.items)) }
            }
            _uiState.update { it.copy(admin = it.admin.copy(loading = false)) }
        }
    }

    fun updateSubscription(tenantId: String, action: String, days: Int, paymentRef: String) {
        val token = credentialStore.getEphemeralAdminToken() ?: return
        viewModelScope.launch {
            val req = AdminSubscriptionRequest(
                action = action,
                days = days,
                paymentRef = paymentRef.trim().takeIf { it.isNotBlank() }
            )
            apiClient.updateAdminSubscription(token, tenantId, req)
                .onSuccess {
                    _uiState.update { it.copy(infoBanner = "Suscripción actualizada ($action)") }
                    refreshAdminData()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = err.message ?: "Error actualizando suscripción") }
                }
        }
    }

    fun testAdminRegex(pattern: String, sampleText: String) {
        val token = credentialStore.getEphemeralAdminToken() ?: return
        viewModelScope.launch {
            apiClient.testAdminRegexRule(token, AdminTestRegexRequest(pattern = pattern, text = sampleText))
                .onSuccess { res ->
                    _uiState.update { it.copy(admin = it.admin.copy(regexTestResult = res)) }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = err.message ?: "Error probando regex") }
                }
        }
    }

    fun publishAdminRegex(provider: String, packageName: String, pattern: String, priority: Int) {
        val token = credentialStore.getEphemeralAdminToken() ?: return
        viewModelScope.launch {
            val req = AdminCreateRegexRequest(
                provider = provider,
                packageName = packageName,
                pattern = pattern,
                priority = priority
            )
            apiClient.createAdminRegexRule(token, req)
                .onSuccess {
                    _uiState.update { it.copy(infoBanner = "Nueva regla Regex publicada") }
                    refreshAdminData()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = err.message ?: "Error publicando regex") }
                }
        }
    }

    fun logoutOwner() {
        OwnerForegroundService.stop(context)
        credentialStore.clearSession()
    }

    fun clearMessages() {
        _uiState.update { it.copy(error = null, infoBanner = null) }
    }

    fun subscriptionBanner(): String? {
        return when (SubscriptionStatus.fromWire(_uiState.value.summary.subscriptionStatus)) {
            SubscriptionStatus.PAST_DUE -> "Tu suscripción venció (en periodo de gracia). Renueva por Yape/Plin para evitar cortes."
            SubscriptionStatus.SUSPENDED -> "Servicio suspendido por suscripción vencida. Los cobros no se están enviando al mostrador."
            else -> null
        }
    }
}
