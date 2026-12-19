package pe.yapealert.feature.worker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import pe.yapealert.core.domain.model.DeviceRole
import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.network.RealtimeWebSocketClient
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.HeartbeatRequest
import pe.yapealert.core.security.SecureCredentialStore
import javax.inject.Inject

@AndroidEntryPoint
class WorkerForegroundService : Service() {

    @Inject lateinit var credentialStore: SecureCredentialStore
    @Inject lateinit var wsClient: RealtimeWebSocketClient
    @Inject lateinit var eventProcessor: WorkerEventProcessor
    @Inject lateinit var apiClient: YapeAlertApiClient
    @Inject lateinit var audioEngine: AudioAnnouncementEngine

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
        val notification = buildNotification("Listo para anunciar pagos en voz alta")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        wsClient.start()
        uploadFcmTokenBestEffort()

        scope.launch {
            wsClient.events.collect { event ->
                eventProcessor.processRealtimeEvent(event)
            }
        }

        scope.launch {
            wsClient.connected.collect { connected ->
                if (connected) {
                    syncTodayVisualOnly()
                }
            }
        }

        scope.launch {
            while (isActive) {
                val health = audioEngine.refreshAudioHealth()
                apiClient.sendHeartbeat(
                    HeartbeatRequest(
                        batteryPct = readBatteryPct(),
                        networkType = readNetworkType(),
                        nlsConnected = true,
                        volumeZero = health.isVolumeZero,
                        btConnected = health.btDeviceName != null
                    )
                )
                delay(60_000L)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = credentialStore.getStoreContext()
        if (session?.role != DeviceRole.WORKER_SPEAKER) {
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    private suspend fun syncTodayVisualOnly() {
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

    private fun uploadFcmTokenBestEffort() {
        runCatching {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    scope.launch { apiClient.updateFcmToken(token) }
                }
            }
        }
    }

    private fun readBatteryPct(): Int {
        val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY).takeIf { it in 0..100 } ?: 100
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
            "Caja Voz PagoAlert",
            NotificationManager.IMPORTANCE_LOW
        )
        nm.createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
            .setContentTitle("PagoAlert — Caja Activa")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    override fun onDestroy() {
        super.onDestroy()
        wsClient.stop()
        scope.cancel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "yapealert_worker_speaker"
        private const val NOTIFICATION_ID = 1002

        fun start(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, WorkerForegroundService::class.java))
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, WorkerForegroundService::class.java))
        }
    }
}
