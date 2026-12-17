package pe.yapealert.app

import android.app.Application
import androidx.hilt.work.HiltWorkerFactory
import androidx.work.Configuration
import dagger.hilt.android.HiltAndroidApp
import pe.yapealert.core.security.SecureCredentialStore
import javax.inject.Inject

@HiltAndroidApp
class YapeAlertApp : Application(), Configuration.Provider {

    @Inject lateinit var workerFactory: HiltWorkerFactory
    @Inject lateinit var credentialStore: SecureCredentialStore

    override fun onCreate() {
        super.onCreate()
        credentialStore.init()
    }

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder()
            .setWorkerFactory(workerFactory)
            .build()
}
