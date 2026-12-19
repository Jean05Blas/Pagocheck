package pe.yapealert.feature.owner

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import android.service.notification.NotificationListenerService
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import pe.yapealert.core.domain.model.DeviceRole
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.HeartbeatRequest
import pe.yapealert.core.security.SecureCredentialStore
import javax.inject.Inject
import kotlin.random.Random

@AndroidEntryPoint
class OwnerForegroundService : Service() {

    @Inject lateinit var credentialStore: SecureCredentialStore
    @Inject lateinit var apiClient: YapeAlertApiClient
    @Inject lateinit var ruleSyncManager: RuleSyncManager

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var heartbeatJob: Job? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
        val notification = buildNotification("Escuchando cobros Yape/Plin en segundo plano")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        registerConnectivityFlush()
        startHeartbeatAndRuleSync()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = credentialStore.getStoreContext()
        if (session?.role != DeviceRole.OWNER_LISTENER) {
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    private fun startHeartbeatAndRuleSync() {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            var ticks = 0
            while (isActive) {
                val nlsConnected = NotificationManagerCompat
                    .getEnabledListenerPackages(this@OwnerForegroundService)
                    .contains(packageName)

                apiClient.sendHeartbeat(
                    HeartbeatRequest(
                        batteryPct = readBatteryPct(),
                        networkType = readNetworkType(),
                        nlsConnected = nlsConnected
                    )
                )

                if (ticks % 15 == 0) {
                    ruleSyncManager.syncFromServer()
                    OutboxSyncWorker.enqueue(applicationContext)
                }
                ticks++
                val jitter = Random.nextLong(-5_000L, 5_000L)
                delay(60_000L + jitter)
            }
        }
    }

    private fun registerConnectivityFlush() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                OutboxSyncWorker.enqueue(applicationContext)
            }
        }
        networkCallback = cb
        runCatching { cm.registerDefaultNetworkCallback(cb) }
    }

    private fun readBatteryPct(): Int {
        val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        if (pct in 0..100) return pct
        val intent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        return if (level >= 0 && scale > 0) (level * 100) / scale else 100
    }

    private fun readNetworkType(): String {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return "none"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "other"
        }
    }

    private fun ensureChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Monitor Dueño PagoAlert",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Mantiene activo el reenvío de cobros hacia tu caja"
        }
        nm.createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("PagoAlert — Modo Dueño")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    override fun onDestroy() {
        super.onDestroy()
        networkCallback?.let { cb ->
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            runCatching { cm.unregisterNetworkCallback(cb) }
        }
        scope.cancel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "yapealert_owner_monitor"
        private const val NOTIFICATION_ID = 1001

        fun start(context: Context) {
            val intent = Intent(context, OwnerForegroundService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, OwnerForegroundService::class.java))
        }
    }
}

@AndroidEntryPoint
class OwnerBootReceiver : BroadcastReceiver() {

    @Inject lateinit var credentialStore: SecureCredentialStore

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val session = credentialStore.getStoreContext() ?: return
            if (session.role == DeviceRole.OWNER_LISTENER) {
                OwnerForegroundService.start(context)
                NotificationListenerService.requestRebind(
                    ComponentName(context, PaymentNotificationListenerService::class.java)
                )
            }
        }
    }
}
