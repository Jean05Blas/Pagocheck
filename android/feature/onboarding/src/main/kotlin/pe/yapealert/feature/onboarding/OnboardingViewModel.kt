package pe.yapealert.feature.onboarding

import android.content.Context
import android.os.Build
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.gms.tasks.Task
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.FirebaseLoginRequest
import pe.yapealert.core.network.dto.FirebaseRegisterRequest
import pe.yapealert.core.network.dto.WorkerPairRequest
import pe.yapealert.core.security.SecureCredentialStore
import pe.yapealert.core.ui.FriendlyErrorMapper
import javax.inject.Inject
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class OnboardingUiState(
    val isLoading: Boolean = false,
    val error: String? = null,
    val infoMessage: String? = null,
    val registeredSuccess: Boolean = false,
    val needsOnboarding: Boolean = false,
    val hasAcceptedTerms: Boolean = false,
    val pendingFirebaseIdToken: String? = null,
    val pendingEmail: String = "",
    val inviteCodeRequired: Boolean = false,
    val rememberedEmail: String = "",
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

    private val _uiState = MutableStateFlow(
        OnboardingUiState(rememberedEmail = credentialStore.getRememberedEmail().orEmpty())
    )
    val uiState: StateFlow<OnboardingUiState> = _uiState.asStateFlow()

    val serverUrl: StateFlow<String> = credentialStore.serverUrlFlow

    init {
        loadPublicConfig()
    }

    fun loadPublicConfig() {
        viewModelScope.launch {
            apiClient.getPublicConfig().onSuccess { cfg ->
                _uiState.update { it.copy(inviteCodeRequired = cfg.inviteCodeRequired) }
            }
        }
    }

    fun clearMessages() {
        _uiState.update { it.copy(error = null, infoMessage = null) }
    }

    fun clearServerTestStatus() {
        _uiState.update { it.copy(serverTestStatus = null, serverTestOk = null) }
    }

    fun saveServerUrl(url: String) {
        if (url.isNotBlank()) {
            credentialStore.saveServerUrl(url)
            loadPublicConfig()
        }
    }

    fun testServerConnection(url: String) {
        val candidate = url.trim().trimEnd('/')
        if (candidate.isBlank()) {
            _uiState.update {
                it.copy(
                    serverTestOk = false,
                    serverTestStatus = "Ingresa una URL válida (https://... o http://...)"
                )
            }
            return
        }
        val normalized = if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
            candidate
        } else {
            "https://$candidate"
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
                    loadPublicConfig()
                    _uiState.update {
                        it.copy(
                            isTestingServer = false,
                            serverTestOk = true,
                            serverTestStatus = "Conectado y guardado: $msg"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isTestingServer = false,
                            serverTestOk = false,
                            serverTestStatus = "Sin conexión: ${FriendlyErrorMapper.toSpanish(err.message)}"
                        )
                    }
                }
        }
    }

    fun signInWithEmail(email: String, password: String, rememberEmail: Boolean) {
        val cleanEmail = email.trim()
        if (cleanEmail.isBlank() || !cleanEmail.contains("@")) {
            _uiState.update { it.copy(error = "Ingresa un correo válido.") }
            return
        }
        if (password.length < 6) {
            _uiState.update { it.copy(error = "Ingresa tu contraseña (mínimo 6 caracteres).") }
            return
        }
        credentialStore.setRememberedEmail(if (rememberEmail) cleanEmail else null)

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null, infoMessage = null) }
            runCatching {
                val auth = FirebaseAuth.getInstance()
                val res = auth.signInWithEmailAndPassword(cleanEmail, password).awaitResult()
                val tokenResult = res.user?.getIdToken(true)?.awaitResult()
                tokenResult?.token ?: error("No se pudo validar tu sesión.")
            }.onSuccess { idToken ->
                exchangeFirebaseLogin(idToken, cleanEmail, acceptedTermsFromStep1 = true)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(isLoading = false, error = mapFirebaseError(err))
                }
            }
        }
    }

    fun registerWithEmail(email: String, password: String, acceptedTerms: Boolean) {
        val cleanEmail = email.trim()
        if (cleanEmail.isBlank() || !cleanEmail.contains("@")) {
            _uiState.update { it.copy(error = "Ingresa un correo válido.") }
            return
        }
        if (password.length < 6) {
            _uiState.update { it.copy(error = "La contraseña debe tener al menos 6 caracteres.") }
            return
        }
        if (!acceptedTerms) {
            _uiState.update { it.copy(error = "Debes aceptar los Términos y Condiciones para registrarte.") }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null, infoMessage = null) }
            runCatching {
                val auth = FirebaseAuth.getInstance()
                val res = auth.createUserWithEmailAndPassword(cleanEmail, password).awaitResult()
                val tokenResult = res.user?.getIdToken(true)?.awaitResult()
                tokenResult?.token ?: error("No se pudo crear tu cuenta.")
            }.onSuccess { idToken ->
                exchangeFirebaseLogin(idToken, cleanEmail, acceptedTermsFromStep1 = true)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(isLoading = false, error = mapFirebaseError(err))
                }
            }
        }
    }

    fun continueWithGoogle(activityContext: Context, isRegistration: Boolean, acceptedTerms: Boolean) {
        if (isRegistration && !acceptedTerms) {
            _uiState.update { it.copy(error = "Debes aceptar los Términos y Condiciones para registrarte.") }
            return
        }
        val webClientId = resolveWebClientId(activityContext)
        if (webClientId.isNullOrBlank()) {
            _uiState.update {
                it.copy(error = "El acceso con Google aún no está activado en esta compilación. Usa tu correo y contraseña.")
            }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null, infoMessage = null) }
            runCatching {
                val cm = CredentialManager.create(activityContext)
                val googleIdOption = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(webClientId)
                    .build()
                val request = GetCredentialRequest.Builder()
                    .addCredentialOption(googleIdOption)
                    .build()
                val credResponse = cm.getCredential(activityContext, request)
                val googleCred = GoogleIdTokenCredential.createFrom(credResponse.credential.data)
                val firebaseCred = GoogleAuthProvider.getCredential(googleCred.idToken, null)
                val authResult = FirebaseAuth.getInstance().signInWithCredential(firebaseCred).awaitResult()
                val idToken = authResult.user?.getIdToken(true)?.awaitResult()?.token
                    ?: error("No se pudo validar tu cuenta de Google.")
                idToken to (authResult.user?.email ?: googleCred.id)
            }.onSuccess { (idToken, email) ->
                exchangeFirebaseLogin(idToken, email, acceptedTermsFromStep1 = isRegistration && acceptedTerms)
            }.onFailure { err ->
                val message = when (err) {
                    is GetCredentialCancellationException -> "Cancelaste el inicio con Google."
                    is NoCredentialException -> "No hay cuentas de Google disponibles o falta activar el cliente OAuth en Firebase."
                    else -> mapFirebaseError(err)
                }
                _uiState.update { it.copy(isLoading = false, error = message) }
            }
        }
    }

    fun sendPasswordReset(email: String) {
        val clean = email.trim()
        if (clean.isBlank() || !clean.contains("@")) {
            _uiState.update { it.copy(error = "Ingresa tu correo para enviarte el enlace de recuperación.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null, infoMessage = null) }
            runCatching {
                FirebaseAuth.getInstance().sendPasswordResetEmail(clean).awaitResult()
            }.onSuccess {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        infoMessage = "Te enviamos un enlace para restablecer tu contraseña a $clean."
                    )
                }
            }.onFailure { err ->
                _uiState.update { it.copy(isLoading = false, error = mapFirebaseError(err)) }
            }
        }
    }

    private suspend fun exchangeFirebaseLogin(
        idToken: String,
        emailHint: String,
        acceptedTermsFromStep1: Boolean = false
    ) {
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        val req = FirebaseLoginRequest(
            idToken = idToken,
            clientType = "android",
            deviceName = deviceName,
            androidIdHash = credentialStore.getHashedAndroidId(),
            replaceListener = true
        )
        apiClient.firebaseLogin(req)
            .onSuccess { res ->
                if (res.needsOnboarding) {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            needsOnboarding = true,
                            hasAcceptedTerms = acceptedTermsFromStep1,
                            pendingFirebaseIdToken = idToken,
                            pendingEmail = res.email ?: emailHint,
                            error = null
                        )
                    }
                } else {
                    val tenantId = res.tenantId.orEmpty()
                    val branchId = res.branchId.orEmpty()
                    val registerId = res.registerId.orEmpty()
                    val deviceId = res.deviceId.orEmpty()
                    val access = res.accessToken.orEmpty()
                    val refresh = res.refreshToken.orEmpty()
                    val secret = res.deviceSecret.orEmpty()
                    if (tenantId.isBlank() || access.isBlank() || secret.isBlank()) {
                        _uiState.update {
                            it.copy(isLoading = false, error = "No pudimos completar tu inicio de sesión.")
                        }
                        return@onSuccess
                    }
                    credentialStore.saveOwnerSession(
                        tenantId = tenantId,
                        branchId = branchId,
                        registerId = registerId,
                        deviceId = deviceId,
                        businessName = res.businessName ?: "Mi Negocio",
                        accessToken = access,
                        refreshToken = refresh,
                        deviceSecret = secret,
                        ownerPin = null
                    )
                    res.settings?.let { credentialStore.saveTenantSettings(it) }
                    _uiState.update { it.copy(isLoading = false, registeredSuccess = true) }
                }
            }
            .onFailure { err ->
                _uiState.update {
                    it.copy(isLoading = false, error = FriendlyErrorMapper.toSpanish(err.message))
                }
            }
    }

    fun completeBusinessOnboarding(
        businessName: String,
        ownerPhoneRaw: String,
        pin: String,
        inviteCode: String = "",
        acceptedTermsInStep2: Boolean = false
    ) {
        val idToken = _uiState.value.pendingFirebaseIdToken
        if (idToken.isNullOrBlank()) {
            _uiState.update { it.copy(error = "Tu sesión venció. Vuelve a iniciar sesión.") }
            return
        }
        if (!_uiState.value.hasAcceptedTerms && !acceptedTermsInStep2) {
            _uiState.update { it.copy(error = "Debes aceptar los Términos y Condiciones para continuar.") }
            return
        }
        val phone = normalizePeruPhone(ownerPhoneRaw)
        if (businessName.trim().length < 2) {
            _uiState.update { it.copy(error = "Ingresa el nombre de tu negocio.") }
            return
        }
        if (phone.length != 9 || !phone.startsWith("9")) {
            _uiState.update { it.copy(error = "Ingresa un celular peruano válido de 9 dígitos (ej. 987654321).") }
            return
        }
        if (pin.length != 4 || !pin.all { it.isDigit() }) {
            _uiState.update { it.copy(error = "El PIN de seguridad debe tener 4 dígitos.") }
            return
        }
        if (_uiState.value.inviteCodeRequired && inviteCode.isBlank()) {
            _uiState.update { it.copy(error = "Ingresa el código de invitación.") }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
            val req = FirebaseRegisterRequest(
                idToken = idToken,
                businessName = businessName.trim(),
                ownerPhone = phone,
                pin = pin,
                inviteCode = inviteCode.trim().takeIf { it.isNotBlank() },
                clientType = "android",
                deviceName = deviceName,
                androidIdHash = credentialStore.getHashedAndroidId()
            )
            apiClient.firebaseRegister(req)
                .onSuccess { res ->
                    credentialStore.saveOwnerSession(
                        tenantId = res.tenantId,
                        branchId = res.branchId,
                        registerId = res.registerId,
                        deviceId = res.deviceId,
                        businessName = res.businessName ?: businessName.trim(),
                        accessToken = res.accessToken,
                        refreshToken = res.refreshToken,
                        deviceSecret = res.deviceSecret,
                        ownerPin = pin
                    )
                    res.settings?.let { credentialStore.saveTenantSettings(it) }
                    _uiState.update { it.copy(isLoading = false, registeredSuccess = true) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(isLoading = false, error = FriendlyErrorMapper.toSpanish(err.message))
                    }
                }
        }
    }

    fun cancelOnboardingToAuth() {
        runCatching { FirebaseAuth.getInstance().signOut() }
        _uiState.update {
            it.copy(needsOnboarding = false, pendingFirebaseIdToken = null, error = null, infoMessage = null)
        }
    }

    fun pairWorker(rawCodeOrQr: String) {
        val code = extractPairingCode(rawCodeOrQr)
        if (code.length != 6) {
            _uiState.update { it.copy(error = "Código inválido. Debe tener 6 caracteres.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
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
                    _uiState.update { it.copy(isLoading = false, registeredSuccess = true) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            error = FriendlyErrorMapper.toSpanish(err.message)
                        )
                    }
                }
        }
    }

    private fun resolveWebClientId(context: Context): String? {
        val resId = context.resources.getIdentifier("default_web_client_id", "string", context.packageName)
        if (resId != 0) {
            val valStr = context.getString(resId).trim()
            if (valStr.isNotBlank()) return valStr
        }
        return FALLBACK_WEB_CLIENT_ID.takeIf { it.isNotBlank() }
    }

    private fun mapFirebaseError(err: Throwable): String {
        val msg = err.message.orEmpty().lowercase()
        return when {
            msg.contains("invalid-credential") || msg.contains("wrong-password") ||
                msg.contains("user-not-found") || msg.contains("supplied auth credential") ->
                "Correo o contraseña incorrectos."
            msg.contains("email-already-in-use") ->
                "Este correo ya está registrado. Intenta ingresar con tu cuenta."
            msg.contains("weak-password") ->
                "La contraseña es muy débil. Usa al menos 6 caracteres."
            msg.contains("invalid-email") ->
                "El formato del correo no es válido."
            msg.contains("network") ->
                "No pudimos conectar. Revisa tu internet e intenta otra vez."
            msg.contains("too-many-requests") ->
                "Demasiados intentos seguidos. Espera unos minutos."
            else -> FriendlyErrorMapper.toSpanish(err.message)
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

    private fun normalizePeruPhone(raw: String): String {
        var digits = raw.filter { it.isDigit() }
        if (digits.startsWith("51") && digits.length == 11) {
            digits = digits.substring(2)
        }
        return digits
    }

    private suspend fun <T> Task<T>.awaitResult(): T =
        suspendCancellableCoroutine { cont ->
            addOnSuccessListener { res -> cont.resume(res) }
            addOnFailureListener { err -> cont.resumeWithException(err) }
        }

    companion object {
        // Populated when Web Client ID (client_type: 3) is provisioned in Firebase Console / google-services.json
        const val FALLBACK_WEB_CLIENT_ID = ""
    }
}
