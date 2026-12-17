package pe.yapealert.feature.onboarding

import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.OwnerRegisterRequest
import pe.yapealert.core.network.dto.WorkerPairRequest
import pe.yapealert.core.security.SecureCredentialStore
import javax.inject.Inject

data class OnboardingUiState(
    val isLoading: Boolean = false,
    val error: String? = null,
    val registeredSuccess: Boolean = false,
    val isTestingServer: Boolean = false,
    val serverTestStatus: String? = null,
    val serverTestOk: Boolean? = null
)

@HiltViewModel
class OnboardingViewModel @Inject constructor(
    private val apiClient: YapeAlertApiClient,
    private val credentialStore: SecureCredentialStore,
    private val json: Json
) : ViewModel() {

    private val _uiState = MutableStateFlow(OnboardingUiState())
    val uiState: StateFlow<OnboardingUiState> = _uiState.asStateFlow()

    val serverUrl: StateFlow<String> = credentialStore.serverUrlFlow

    fun clearError() {
        _uiState.value = _uiState.value.copy(error = null)
    }

    fun clearServerTestStatus() {
        _uiState.value = _uiState.value.copy(serverTestStatus = null, serverTestOk = null)
    }

    fun saveServerUrl(url: String) {
        if (url.isNotBlank()) {
            credentialStore.saveServerUrl(url)
        }
    }

    fun testServerConnection(url: String) {
        val candidate = url.trim().trimEnd('/')
        if (candidate.isBlank()) {
            _uiState.value = _uiState.value.copy(
                serverTestOk = false,
                serverTestStatus = "Ingresa una URL válida (https://... o http://...)"
            )
            return
        }
        val normalized = if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
            candidate
        } else {
            "https://$candidate"
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(
                isTestingServer = true,
                serverTestStatus = "Probando $normalized/health/ready...",
                serverTestOk = null
            )
            apiClient.checkHealth(normalized)
                .onSuccess { msg ->
                    credentialStore.saveServerUrl(normalized)
                    _uiState.value = _uiState.value.copy(
                        isTestingServer = false,
                        serverTestOk = true,
                        serverTestStatus = "Conectado y guardado: $msg"
                    )
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        isTestingServer = false,
                        serverTestOk = false,
                        serverTestStatus = "Sin conexión: ${err.message ?: "Error de red"}"
                    )
                }
        }
    }

    fun registerOwner(
        businessName: String,
        ownerPhone: String,
        pin: String,
        inviteCode: String = ""
    ) {
        if (businessName.isBlank() || ownerPhone.length < 9 || pin.length != 4 || !pin.all { it.isDigit() }) {
            _uiState.value = _uiState.value.copy(error = "Verifica nombre del local, celular y PIN de 4 dígitos.")
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true, error = null)
            val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
            val req = OwnerRegisterRequest(
                businessName = businessName.trim(),
                ownerPhone = ownerPhone.trim(),
                pin = pin,
                deviceName = deviceName,
                androidIdHash = credentialStore.getHashedAndroidId(),
                inviteCode = inviteCode.trim().takeIf { it.isNotBlank() }
            )
            apiClient.registerOwner(req)
                .onSuccess { res ->
                    credentialStore.saveOwnerSession(
                        tenantId = res.tenantId,
                        branchId = res.branchId,
                        registerId = res.registerId,
                        deviceId = res.deviceId,
                        businessName = businessName.trim(),
                        accessToken = res.accessToken,
                        refreshToken = res.refreshToken,
                        deviceSecret = res.deviceSecret,
                        ownerPin = pin
                    )
                    _uiState.value = _uiState.value.copy(isLoading = false, registeredSuccess = true)
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        error = err.message ?: "Error al registrar negocio"
                    )
                }
        }
    }

    fun pairWorker(rawCodeOrQr: String) {
        val code = extractPairingCode(rawCodeOrQr)
        if (code.length != 6) {
            _uiState.value = _uiState.value.copy(error = "Código inválido. Debe tener 6 caracteres.")
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true, error = null)
            val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
            val req = WorkerPairRequest(
                code = code,
                deviceName = deviceName,
                androidIdHash = credentialStore.getHashedAndroidId()
            )
            apiClient.pairWorker(req)
                .onSuccess { res ->
                    credentialStore.saveWorkerSession(
                        tenantId = res.tenantId,
                        branchId = res.branchId,
                        registerId = res.registerId,
                        deviceId = res.deviceId,
                        businessName = res.businessName,
                        accessToken = res.accessToken,
                        refreshToken = res.refreshToken
                    )
                    _uiState.value = _uiState.value.copy(isLoading = false, registeredSuccess = true)
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        error = err.message ?: "Código vencido o inválido"
                    )
                }
        }
    }

    private fun extractPairingCode(input: String): String {
        val trimmed = input.trim()
        if (trimmed.startsWith("{")) {
            val fromJson = runCatching {
                json.parseToJsonElement(trimmed).jsonObject["code"]?.jsonPrimitive?.content
            }.getOrNull()
            if (!fromJson.isNullOrBlank()) return fromJson.trim().uppercase()
        }
        if (trimmed.contains("code=")) {
            val part = trimmed.substringAfter("code=").substringBefore("&")
            if (part.isNotBlank()) return part.trim().uppercase()
        }
        return trimmed.uppercase()
    }
}
