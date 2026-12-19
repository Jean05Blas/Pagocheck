package pe.yapealert.core.security

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.provider.Settings
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import pe.yapealert.core.domain.model.DeviceRole
import pe.yapealert.core.domain.model.StoreContext
import pe.yapealert.core.domain.model.TenantSettings
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SecureCredentialStore @Inject constructor(
    @ApplicationContext private val context: Context
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val prefs: SharedPreferences by lazy {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    private val _sessionFlow = MutableStateFlow<StoreContext?>(null)
    val sessionFlow: StateFlow<StoreContext?> = _sessionFlow.asStateFlow()

    private val _settingsFlow = MutableStateFlow(TenantSettings())
    val settingsFlow: StateFlow<TenantSettings> = _settingsFlow.asStateFlow()

    private val _serverUrlFlow = MutableStateFlow(DEFAULT_SERVER_URL)
    val serverUrlFlow: StateFlow<String> = _serverUrlFlow.asStateFlow()

    private val _localWorkerMutedFlow = MutableStateFlow(false)
    val localWorkerMutedFlow: StateFlow<Boolean> = _localWorkerMutedFlow.asStateFlow()

    fun init() {
        val saved = prefs.getString(KEY_SERVER_URL, null)?.trim()?.trimEnd('/')
        if (saved == LEGACY_EMULATOR_URL && DEFAULT_SERVER_URL != LEGACY_EMULATOR_URL) {
            prefs.edit().remove(KEY_SERVER_URL).apply()
        }
        _sessionFlow.value = readStoreContext()
        _settingsFlow.value = readTenantSettings()
        _serverUrlFlow.value = getServerUrl()
        _localWorkerMutedFlow.value = prefs.getBoolean(KEY_LOCAL_WORKER_MUTED, false)
    }

    fun getServerUrl(): String {
        val saved = prefs.getString(KEY_SERVER_URL, null)?.trim()?.trimEnd('/')
        return if (!saved.isNullOrBlank()) saved else DEFAULT_SERVER_URL
    }

    fun saveServerUrl(url: String) {
        val normalized = normalizeServerUrl(url)
        prefs.edit().putString(KEY_SERVER_URL, normalized).apply()
        _serverUrlFlow.value = normalized
    }

    fun getRememberedEmail(): String? = prefs.getString(KEY_REMEMBERED_EMAIL, null)

    fun setRememberedEmail(email: String?) {
        val editor = prefs.edit()
        if (email.isNullOrBlank()) {
            editor.remove(KEY_REMEMBERED_EMAIL)
        } else {
            editor.putString(KEY_REMEMBERED_EMAIL, email.trim())
        }
        editor.apply()
    }

    fun isLocalWorkerMuted(): Boolean = _localWorkerMutedFlow.value

    fun setLocalWorkerMuted(muted: Boolean) {
        prefs.edit().putBoolean(KEY_LOCAL_WORKER_MUTED, muted).apply()
        _localWorkerMutedFlow.value = muted
    }

    fun saveOwnerSession(
        tenantId: String,
        branchId: String,
        registerId: String,
        deviceId: String,
        businessName: String,
        accessToken: String,
        refreshToken: String,
        deviceSecret: String,
        ownerPin: String? = null
    ) {
        val editor = prefs.edit()
            .putString(KEY_TENANT_ID, tenantId)
            .putString(KEY_BRANCH_ID, branchId)
            .putString(KEY_REGISTER_ID, registerId)
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_BUSINESS_NAME, businessName)
            .putString(KEY_ROLE, DeviceRole.OWNER_LISTENER.wireValue)
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putString(KEY_REFRESH_TOKEN, refreshToken)
            .putString(KEY_DEVICE_SECRET, deviceSecret)

        if (!ownerPin.isNullOrBlank()) {
            val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
            val pinHash = hashPin(ownerPin, salt)
            editor
                .putString(KEY_PIN_SALT, salt.joinToString("") { "%02x".format(it) })
                .putString(KEY_PIN_HASH, pinHash)
        } else {
            editor.remove(KEY_PIN_SALT).remove(KEY_PIN_HASH)
        }

        editor.apply()
        _sessionFlow.value = readStoreContext()
    }

    fun saveWorkerSession(
        tenantId: String,
        branchId: String,
        registerId: String,
        deviceId: String,
        businessName: String,
        accessToken: String,
        refreshToken: String
    ) {
        prefs.edit()
            .putString(KEY_TENANT_ID, tenantId)
            .putString(KEY_BRANCH_ID, branchId)
            .putString(KEY_REGISTER_ID, registerId)
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_BUSINESS_NAME, businessName)
            .putString(KEY_ROLE, DeviceRole.WORKER_SPEAKER.wireValue)
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putString(KEY_REFRESH_TOKEN, refreshToken)
            .remove(KEY_DEVICE_SECRET)
            .remove(KEY_PIN_HASH)
            .remove(KEY_PIN_SALT)
            .apply()
        _sessionFlow.value = readStoreContext()
    }

    fun updateTokens(accessToken: String, refreshToken: String) {
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putString(KEY_REFRESH_TOKEN, refreshToken)
            .apply()
    }

    fun saveTenantSettings(settings: TenantSettings) {
        prefs.edit()
            .putString(KEY_TENANT_SETTINGS, json.encodeToString(TenantSettings.serializer(), settings))
            .apply()
        _settingsFlow.value = settings
    }

    fun getTenantSettings(): TenantSettings = _settingsFlow.value

    fun getAccessToken(): String? = prefs.getString(KEY_ACCESS_TOKEN, null)
    fun getRefreshToken(): String? = prefs.getString(KEY_REFRESH_TOKEN, null)
    fun getDeviceSecret(): String? = prefs.getString(KEY_DEVICE_SECRET, null)
    fun getDeviceId(): String? = prefs.getString(KEY_DEVICE_ID, null)
    fun getStoreContext(): StoreContext? = _sessionFlow.value ?: readStoreContext()

    fun hasLocalPin(): Boolean =
        !prefs.getString(KEY_PIN_HASH, null).isNullOrBlank() &&
            !prefs.getString(KEY_PIN_SALT, null).isNullOrBlank()

    fun verifyLocalPin(candidatePin: String): Boolean {
        val storedHash = prefs.getString(KEY_PIN_HASH, null) ?: return false
        val saltHex = prefs.getString(KEY_PIN_SALT, null) ?: return false
        val salt = saltHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        return hashPin(candidatePin, salt) == storedHash
    }

    @SuppressLint("HardwareIds")
    fun getHashedAndroidId(): String {
        val raw = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: "unknown"
        return HmacSigner.sha256Hex("yapealert:$raw")
    }

    fun clearSession() {
        val preservedUrl = getServerUrl()
        val preservedEmail = getRememberedEmail()
        val editor = prefs.edit().clear().putString(KEY_SERVER_URL, preservedUrl)
        if (!preservedEmail.isNullOrBlank()) {
            editor.putString(KEY_REMEMBERED_EMAIL, preservedEmail)
        }
        editor.apply()
        _sessionFlow.value = null
        _settingsFlow.value = TenantSettings()
        _localWorkerMutedFlow.value = false
    }

    private fun normalizeServerUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else {
            "https://$trimmed"
        }
    }

    private fun readStoreContext(): StoreContext? {
        val tenantId = prefs.getString(KEY_TENANT_ID, null) ?: return null
        val branchId = prefs.getString(KEY_BRANCH_ID, null) ?: return null
        val registerId = prefs.getString(KEY_REGISTER_ID, null) ?: return null
        val deviceId = prefs.getString(KEY_DEVICE_ID, null) ?: return null
        val businessName = prefs.getString(KEY_BUSINESS_NAME, null) ?: "Mi Negocio"
        val role = DeviceRole.fromWire(prefs.getString(KEY_ROLE, null)) ?: return null
        return StoreContext(tenantId, branchId, registerId, deviceId, businessName, role)
    }

    private fun readTenantSettings(): TenantSettings {
        val raw = prefs.getString(KEY_TENANT_SETTINGS, null) ?: return TenantSettings()
        return runCatching {
            json.decodeFromString(TenantSettings.serializer(), raw)
        }.getOrDefault(TenantSettings())
    }

    private fun hashPin(pin: String, salt: ByteArray): String {
        val spec = PBEKeySpec(pin.toCharArray(), salt, 10_000, 256)
        val bytes = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        return bytes.joinToString("") { "%02x".format(it) }
    }

    private companion object {
        const val LEGACY_EMULATOR_URL = "http://10.0.2.2:3000"
        val DEFAULT_SERVER_URL: String
            get() = BuildConfig.DEFAULT_SERVER_URL.trim().trimEnd('/')
        const val PREFS_NAME = "yape_alert_secure_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_REMEMBERED_EMAIL = "remembered_email"
        const val KEY_LOCAL_WORKER_MUTED = "local_worker_muted"
        const val KEY_TENANT_ID = "tenant_id"
        const val KEY_BRANCH_ID = "branch_id"
        const val KEY_REGISTER_ID = "register_id"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_BUSINESS_NAME = "business_name"
        const val KEY_ROLE = "role"
        const val KEY_ACCESS_TOKEN = "access_token"
        const val KEY_REFRESH_TOKEN = "refresh_token"
        const val KEY_DEVICE_SECRET = "device_secret"
        const val KEY_PIN_SALT = "pin_salt"
        const val KEY_PIN_HASH = "pin_hash"
        const val KEY_TENANT_SETTINGS = "tenant_settings"
    }
}
