package pe.yapealert.feature.owner

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.os.PowerManager
import android.os.Process
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import pe.yapealert.core.database.dao.PendingPaymentDao
import pe.yapealert.core.database.entity.PendingPaymentEntity
import pe.yapealert.core.domain.model.ActiveHoursEvaluator
import pe.yapealert.core.domain.model.DeviceRole
import pe.yapealert.core.domain.parser.ParseResult
import pe.yapealert.core.domain.parser.RawNotificationInput
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.PaymentIngestRequest
import pe.yapealert.core.security.ApkSignatureVerifier
import pe.yapealert.core.security.HmacSigner
import pe.yapealert.core.security.SecureCredentialStore
import java.util.UUID
import javax.inject.Inject

@AndroidEntryPoint
class PaymentNotificationListenerService : NotificationListenerService() {

    @Inject lateinit var credentialStore: SecureCredentialStore
    @Inject lateinit var ruleSyncManager: RuleSyncManager
    @Inject lateinit var apkSignatureVerifier: ApkSignatureVerifier
    @Inject lateinit var pendingPaymentDao: PendingPaymentDao
    @Inject lateinit var apiClient: YapeAlertApiClient

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() {
        super.onListenerConnected()
        scope.launch {
            ruleSyncManager.getEngine()
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        val session = credentialStore.getStoreContext()
        if (session?.role == DeviceRole.OWNER_LISTENER) {
            requestRebind(ComponentName(this, PaymentNotificationListenerService::class.java))
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val session = credentialStore.getStoreContext() ?: return
        if (session.role != DeviceRole.OWNER_LISTENER) return
        if (sbn.packageName == packageName) return
        if (sbn.isOngoing) return
        if (sbn.user != Process.myUserHandle()) return

        val settings = credentialStore.getTenantSettings()
        if (!ActiveHoursEvaluator.shouldRelayNow(settings)) return

        val notification = sbn.notification ?: return
        val extras = notification.extras ?: return
        val isSummaryFlag = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0

        if (isSummaryFlag && hasActiveChildNotifications(sbn)) {
            return
        }

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val normalText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()
        val linesText = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.joinToString(" | ") { it.toString() }

        val body = listOfNotNull(bigText, normalText, subText, linesText)
            .filter { it.isNotBlank() }
            .distinct()
            .joinToString(" ")

        if (title.isBlank() && body.isBlank()) return

        val pkg = sbn.packageName
        val sbnKey = sbn.key ?: "$pkg:${sbn.id}:${sbn.postTime}"
        val postTime = sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis()

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "YapeAlert:NlsCapture").apply {
            setReferenceCounted(false)
            acquire(8_000L)
        }

        scope.launch {
            try {
                val engine = ruleSyncManager.getEngine()
                val certSha256 = apkSignatureVerifier.getCertSha256(pkg)
                val parsed = engine.parse(
                    input = RawNotificationInput(
                        packageName = pkg,
                        title = title,
                        body = body,
                        occurredAtMs = postTime,
                        certSha256 = certSha256,
                        isGroupedSummary = isSummaryFlag
                    ),
                    includeSecurityCode = settings.showSecurityCode
                )

                val entity = when (parsed) {
                    is ParseResult.Matched -> {
                        val clientEventId = UUID.randomUUID().toString()
                        val normalizedSender = parsed.senderName.trim().lowercase()
                        val fingerprint = HmacSigner.sha256Hex(
                            "${parsed.provider.wireValue}|${parsed.amountCents}|$normalizedSender|${parsed.securityCode.orEmpty()}"
                        )
                        PendingPaymentEntity(
                            clientEventId = clientEventId,
                            notificationKeyHash = HmacSigner.sha256Hex(sbnKey),
                            textHash = HmacSigner.sha256Hex("$title|$body"),
                            contentFingerprint = fingerprint,
                            provider = parsed.provider.wireValue,
                            amountCents = parsed.amountCents,
                            currency = parsed.currency,
                            senderName = parsed.senderName,
                            securityCode = parsed.securityCode,
                            occurredAtMs = postTime,
                            isGroupedSummary = false,
                            status = "PENDING",
                            retryCount = 0,
                            createdAtMs = System.currentTimeMillis()
                        )
                    }
                    is ParseResult.GroupedSummary -> {
                        val clientEventId = UUID.randomUUID().toString()
                        val minuteBucket = postTime / 60_000L
                        val fingerprint = HmacSigner.sha256Hex("summary|${parsed.provider.wireValue}|$minuteBucket")
                        PendingPaymentEntity(
                            clientEventId = clientEventId,
                            notificationKeyHash = HmacSigner.sha256Hex(sbnKey),
                            textHash = HmacSigner.sha256Hex("$title|$body"),
                            contentFingerprint = fingerprint,
                            provider = parsed.provider.wireValue,
                            amountCents = 0L,
                            currency = "PEN",
                            senderName = "Pagos agrupados",
                            securityCode = null,
                            occurredAtMs = postTime,
                            isGroupedSummary = true,
                            status = "PENDING",
                            retryCount = 0,
                            createdAtMs = System.currentTimeMillis()
                        )
                    }
                    is ParseResult.Ignored, is ParseResult.UnmatchedCandidate -> null
                } ?: return@launch

                pendingPaymentDao.insert(entity)

                // Fast-path immediate delivery; fallback to WorkManager exponential backoff if offline.
                val req = PaymentIngestRequest(
                    clientEventId = entity.clientEventId,
                    notificationKeyHash = entity.notificationKeyHash,
                    textHash = entity.textHash,
                    contentFingerprint = entity.contentFingerprint,
                    provider = entity.provider,
                    amountCents = entity.amountCents,
                    currency = entity.currency,
                    senderName = entity.senderName,
                    securityCode = entity.securityCode,
                    occurredAtMs = entity.occurredAtMs,
                    isGroupedSummary = entity.isGroupedSummary
                )
                val fastPath = apiClient.ingestPayment(req)
                if (fastPath.isSuccess) {
                    pendingPaymentDao.markSentAndClearCode(entity.clientEventId)
                } else {
                    OutboxSyncWorker.enqueue(applicationContext)
                }
            } finally {
                if (wakeLock.isHeld) wakeLock.release()
            }
        }
    }

    private fun hasActiveChildNotifications(summary: StatusBarNotification): Boolean {
        val active = runCatching { activeNotifications }.getOrNull() ?: return false
        return active.any { candidate ->
            candidate.packageName == summary.packageName &&
                candidate.key != summary.key &&
                (candidate.notification.flags and Notification.FLAG_GROUP_SUMMARY) == 0 &&
                kotlin.math.abs(candidate.postTime - summary.postTime) < 10_000L
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
    }
}
