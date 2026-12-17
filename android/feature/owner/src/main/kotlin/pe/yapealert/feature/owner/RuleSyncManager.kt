package pe.yapealert.feature.owner

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import pe.yapealert.core.database.dao.RegexConfigDao
import pe.yapealert.core.database.entity.CachedRegexConfigEntity
import pe.yapealert.core.domain.model.RegexConfig
import pe.yapealert.core.domain.parser.PaymentRegexEngine
import pe.yapealert.core.network.YapeAlertApiClient
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class RuleSyncManager @Inject constructor(
    @ApplicationContext private val context: Context,
    private val regexConfigDao: RegexConfigDao,
    private val apiClient: YapeAlertApiClient,
    private val json: Json
) {
    private val initMutex = Mutex()

    @Volatile
    private var activeEngine: PaymentRegexEngine? = null

    suspend fun getEngine(): PaymentRegexEngine {
        activeEngine?.let { return it }
        return initMutex.withLock {
            activeEngine?.let { return@withLock it }
            val cached = regexConfigDao.get()
            val config = cached?.let {
                runCatching { json.decodeFromString(RegexConfig.serializer(), it.configJson) }.getOrNull()
            } ?: loadBundledFallback()

            val engine = PaymentRegexEngine(config)
            activeEngine = engine
            engine
        }
    }

    suspend fun syncFromServer(): Boolean {
        val currentVersion = getEngine().version
        val remote = apiClient.fetchRegexRules(sinceVersion = currentVersion).getOrNull() ?: return false
        if (remote.version <= currentVersion && activeEngine != null) return false

        // Compile before persisting so malformed rules cannot break local parsing.
        val compiled = runCatching { PaymentRegexEngine(remote) }.getOrNull() ?: return false
        val encoded = json.encodeToString(RegexConfig.serializer(), remote)
        regexConfigDao.save(
            CachedRegexConfigEntity(
                id = 1,
                version = remote.version,
                configJson = encoded,
                updatedAtMs = System.currentTimeMillis()
            )
        )
        activeEngine = compiled
        return true
    }

    private fun loadBundledFallback(): RegexConfig {
        val raw = context.assets.open("rules_v1_fallback.json").bufferedReader().use { it.readText() }
        return json.decodeFromString(RegexConfig.serializer(), raw)
    }
}
