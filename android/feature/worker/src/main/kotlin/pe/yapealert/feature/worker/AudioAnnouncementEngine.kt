package pe.yapealert.feature.worker

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import pe.yapealert.core.domain.audio.AnnouncementFormatter
import pe.yapealert.core.domain.model.PaymentEvent
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.PI
import kotlin.math.sin

data class AudioHealthState(
    val isVolumeZero: Boolean = false,
    val volumePercent: Int = 100,
    val isDndBlocking: Boolean = false,
    val btDeviceName: String? = null,
    val ttsReady: Boolean = false
)

@Singleton
class AudioAnnouncementEngine @Inject constructor(
    @ApplicationContext private val context: Context
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val notificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager

    private val queue = Channel<String>(Channel.UNLIMITED)
    private val utteranceWaiters = ConcurrentHashMap<String, CompletableDeferred<Unit>>()

    private val _audioHealth = MutableStateFlow(AudioHealthState())
    val audioHealth: StateFlow<AudioHealthState> = _audioHealth.asStateFlow()

    private val ttsReadyDeferred = CompletableDeferred<Boolean>()
    private var tts: TextToSpeech? = null

    private val speechAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    private val deviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
            refreshAudioHealth()
        }
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
            refreshAudioHealth()
        }
    }

    init {
        initTtsWarmUp()
        audioManager.registerAudioDeviceCallback(deviceCallback, null)
        refreshAudioHealth()
        scope.launch {
            for (spokenText in queue) {
                playSingleAnnouncement(spokenText)
            }
        }
    }

    private fun initTtsWarmUp() {
        tts = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val engine = tts
                if (engine != null) {
                    val locales = listOf(Locale("es", "PE"), Locale("es", "419"), Locale("es", "ES"))
                    for (loc in locales) {
                        val avail = engine.isLanguageAvailable(loc)
                        if (avail >= TextToSpeech.LANG_AVAILABLE) {
                            engine.language = loc
                            break
                        }
                    }
                    engine.setAudioAttributes(speechAttributes)
                    engine.setSpeechRate(1.02f)
                    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) {
                            utteranceId?.let { utteranceWaiters.remove(it)?.complete(Unit) }
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            utteranceId?.let { utteranceWaiters.remove(it)?.complete(Unit) }
                        }

                        override fun onError(utteranceId: String?, errorCode: Int) {
                            utteranceId?.let { utteranceWaiters.remove(it)?.complete(Unit) }
                        }
                    })
                    _audioHealth.value = _audioHealth.value.copy(ttsReady = true)
                    ttsReadyDeferred.complete(true)
                    return@TextToSpeech
                }
            }
            ttsReadyDeferred.complete(false)
        }
    }

    fun refreshAudioHealth(): AudioHealthState {
        val currentVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
        val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val pct = (currentVol * 100) / maxVol
        val dnd = notificationManager.currentInterruptionFilter.let {
            it == NotificationManager.INTERRUPTION_FILTER_NONE ||
                it == NotificationManager.INTERRUPTION_FILTER_ALARMS
        }
        val btName = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            .firstOrNull {
                it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
                    (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && it.type == AudioDeviceInfo.TYPE_BLE_SPEAKER)
            }
            ?.productName
            ?.toString()

        val updated = _audioHealth.value.copy(
            isVolumeZero = currentVol == 0,
            volumePercent = pct,
            isDndBlocking = dnd,
            btDeviceName = btName
        )
        _audioHealth.value = updated
        return updated
    }

    fun announcePayment(event: PaymentEvent) {
        val text = AnnouncementFormatter.formatSpokenText(event, System.currentTimeMillis())
        queue.trySend(text)
    }

    fun announceSystemNotice(text: String) {
        queue.trySend(text)
    }

    fun playTestSound() {
        queue.trySend("Prueba de sonido YapeAlert. Parlante listo para anunciar cobros.")
    }

    private suspend fun playSingleAnnouncement(spokenText: String) {
        val health = refreshAudioHealth()
        if (health.isVolumeZero) {
            vibrateWarning()
        }

        val wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "YapeAlert:WorkerTts").apply {
            setReferenceCounted(false)
            acquire(15_000L)
        }

        val focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(speechAttributes)
            .setWillPauseWhenDucked(false)
            .build()

        val focusGranted = audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        try {
            // Wake sleeping Bluetooth A2DP speakers before speaking the payment amount.
            playPreRollChime()

            val ready = withTimeoutOrNull(4_000L) { ttsReadyDeferred.await() } ?: false
            val engine = tts
            if (ready && engine != null) {
                val utteranceId = UUID.randomUUID().toString()
                val done = CompletableDeferred<Unit>()
                utteranceWaiters[utteranceId] = done
                val params = Bundle().apply {
                    putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC)
                }
                engine.speak(spokenText, TextToSpeech.QUEUE_FLUSH, params, utteranceId)
                withTimeoutOrNull(12_000L) { done.await() }
                utteranceWaiters.remove(utteranceId)
            }
        } finally {
            if (focusGranted) {
                audioManager.abandonAudioFocusRequest(focusRequest)
            }
            if (wakeLock.isHeld) {
                wakeLock.release()
            }
        }
    }

    /**
     * Generates a gentle 480ms two-note chime in memory so Bluetooth speakers wake from standby
     * without clipping the spoken amount.
     */
    private fun playPreRollChime() {
        runCatching {
            val sampleRate = 22050
            val durationMs = 480
            val totalSamples = (sampleRate * durationMs) / 1000
            val pcm = ShortArray(totalSamples)
            val half = totalSamples / 2
            for (i in 0 until totalSamples) {
                val freq = if (i < half) 880.0 else 1174.66
                val localPos = if (i < half) i.toDouble() / half else (i - half).toDouble() / half
                val envelope = sin(PI * localPos) // Smooth fade in/out avoids speaker pop
                val sample = sin(2.0 * PI * freq * i / sampleRate) * envelope * 0.35
                pcm[i] = (sample * Short.MAX_VALUE).toInt().toShort()
            }
            val track = AudioTrack.Builder()
                .setAudioAttributes(speechAttributes)
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes(pcm.size * 2)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build()
            track.write(pcm, 0, pcm.size)
            track.play()
            Thread.sleep(durationMs.toLong() + 40L)
            track.stop()
            track.release()
        }
    }

    @Suppress("DEPRECATION")
    private fun vibrateWarning() {
        runCatching {
            val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            vibrator.vibrate(VibrationEffect.createOneShot(350L, VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }
}
