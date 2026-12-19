package pe.yapealert.core.network

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import pe.yapealert.core.domain.model.OwnerConnectionStatus
import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.RealtimeEvent
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.network.dto.WsFrameDto
import pe.yapealert.core.security.SecureCredentialStore
import java.net.URLEncoder
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.min
import kotlin.random.Random

@Singleton
class RealtimeWebSocketClient @Inject constructor(
    private val okHttpClient: OkHttpClient,
    private val credentialStore: SecureCredentialStore,
    private val json: Json
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _events = MutableSharedFlow<RealtimeEvent>(extraBufferCapacity = 64)
    val events: SharedFlow<RealtimeEvent> = _events.asSharedFlow()

    private val _connected = MutableStateFlow(false)
    val connected: StateFlow<Boolean> = _connected.asStateFlow()

    private var activeSocket: WebSocket? = null
    private var connectionLoopJob: Job? = null
    private var shouldRun = false

    fun start() {
        if (shouldRun) return
        shouldRun = true
        connectionLoopJob = scope.launch {
            var attempt = 0
            while (isActive && shouldRun) {
                val token = credentialStore.getAccessToken()
                if (token.isNullOrBlank()) {
                    delay(2_000L)
                    continue
                }
                val wsUrl = buildWsUrl(credentialStore.getServerUrl(), token)
                val socketClosed = kotlinx.coroutines.CompletableDeferred<Int>()

                val req = Request.Builder().url(wsUrl).build()
                activeSocket = okHttpClient.newWebSocket(req, object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        attempt = 0
                        _connected.value = true
                    }

                    override fun onMessage(webSocket: WebSocket, text: String) {
                        val parsed = parseFrame(text) ?: return
                        _events.tryEmit(parsed)
                        if (parsed is RealtimeEvent.DeviceRevoked) {
                            shouldRun = false
                            webSocket.close(1000, "device_revoked")
                        }
                    }

                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                        webSocket.close(code, reason)
                    }

                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        _connected.value = false
                        socketClosed.complete(code)
                    }

                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        _connected.value = false
                        socketClosed.complete(-1)
                    }
                })

                val closeCode = socketClosed.await()
                activeSocket = null
                if (closeCode == 4001) {
                    // Device explicitly revoked by owner.
                    shouldRun = false
                    break
                }
                val baseDelay = min(30_000L, 1_000L shl min(attempt, 5))
                val jitter = Random.nextLong(0L, 1_000L)
                attempt++
                delay(baseDelay + jitter)
            }
        }
    }

    fun stop() {
        shouldRun = false
        connectionLoopJob?.cancel()
        connectionLoopJob = null
        activeSocket?.close(1000, "client_stop")
        activeSocket = null
        _connected.value = false
    }

    private fun parseFrame(raw: String): RealtimeEvent? {
        val frame = runCatching { json.decodeFromString(WsFrameDto.serializer(), raw) }.getOrNull()
            ?: return null
        val d = frame.data
        return when (frame.type) {
            "payment.new" -> {
                val id = frame.eventId ?: d["id"]?.jsonPrimitive?.contentOrNull ?: return null
                val provider = PaymentProvider.fromWire(d["provider"]?.jsonPrimitive?.contentOrNull)
                val amountCents = d["amount_cents"]?.jsonPrimitive?.longOrNull ?: return null
                val senderName = d["sender_name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "Cliente"
                val securityCode = d["security_code"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                val occurredAtMs = d["occurred_at_ms"]?.jsonPrimitive?.longOrNull ?: System.currentTimeMillis()
                val muted = d["muted"]?.jsonPrimitive?.booleanOrNull ?: false
                RealtimeEvent.PaymentNew(
                    eventId = id,
                    emittedAtMs = frame.emittedAt,
                    payment = PaymentEvent(
                        id = id,
                        provider = provider,
                        amountCents = amountCents,
                        senderName = senderName,
                        securityCode = securityCode,
                        occurredAtMs = occurredAtMs,
                        isGroupedSummary = false
                    ),
                    muted = muted
                )
            }
            "payment.grouped_summary" -> {
                val id = frame.eventId ?: d["id"]?.jsonPrimitive?.contentOrNull ?: return null
                val provider = PaymentProvider.fromWire(d["provider"]?.jsonPrimitive?.contentOrNull)
                val occurredAtMs = d["occurred_at_ms"]?.jsonPrimitive?.longOrNull ?: System.currentTimeMillis()
                RealtimeEvent.PaymentGroupedSummary(
                    eventId = id,
                    emittedAtMs = frame.emittedAt,
                    provider = provider,
                    occurredAtMs = occurredAtMs
                )
            }
            "owner.status" -> {
                val rawStatus = d["status"]?.jsonPrimitive?.contentOrNull ?: "offline"
                val mapped = when (rawStatus.lowercase()) {
                    "online" -> OwnerConnectionStatus.ONLINE
                    "verifying" -> OwnerConnectionStatus.VERIFYING
                    else -> OwnerConnectionStatus.OFFLINE
                }
                RealtimeEvent.OwnerStatusChanged(
                    eventId = frame.eventId,
                    emittedAtMs = frame.emittedAt,
                    status = mapped,
                    reason = d["reason"]?.jsonPrimitive?.contentOrNull
                )
            }
            "subscription.status" -> {
                val status = SubscriptionStatus.fromWire(d["status"]?.jsonPrimitive?.contentOrNull)
                RealtimeEvent.SubscriptionStatusChanged(
                    eventId = frame.eventId,
                    emittedAtMs = frame.emittedAt,
                    status = status,
                    message = d["message"]?.jsonPrimitive?.contentOrNull
                )
            }
            "device.settings" -> {
                RealtimeEvent.DeviceSettingsChanged(
                    eventId = frame.eventId,
                    emittedAtMs = frame.emittedAt,
                    deviceId = d["device_id"]?.jsonPrimitive?.contentOrNull ?: "",
                    alias = d["alias"]?.jsonPrimitive?.contentOrNull,
                    isMuted = d["is_muted"]?.jsonPrimitive?.booleanOrNull ?: false,
                    mutedUntil = d["muted_until"]?.jsonPrimitive?.contentOrNull,
                    isPaused = d["is_paused"]?.jsonPrimitive?.booleanOrNull ?: false,
                    pausedUntil = d["paused_until"]?.jsonPrimitive?.contentOrNull
                )
            }
            "device.revoked" -> {
                val deviceId = d["device_id"]?.jsonPrimitive?.contentOrNull ?: ""
                RealtimeEvent.DeviceRevoked(
                    eventId = frame.eventId,
                    emittedAtMs = frame.emittedAt,
                    deviceId = deviceId
                )
            }
            else -> null
        }
    }

    private fun buildWsUrl(httpBase: String, token: String): String {
        val wsBase = when {
            httpBase.startsWith("https://") -> "wss://" + httpBase.removePrefix("https://")
            httpBase.startsWith("http://") -> "ws://" + httpBase.removePrefix("http://")
            else -> httpBase
        }.trimEnd('/')
        val encoded = URLEncoder.encode(token, "UTF-8")
        return "$wsBase/v1/realtime?token=$encoded"
    }
}
