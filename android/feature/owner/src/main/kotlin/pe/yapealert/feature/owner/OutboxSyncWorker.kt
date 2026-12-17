package pe.yapealert.feature.owner

import android.content.Context
import androidx.hilt.work.HiltWorker
import androidx.work.*
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import pe.yapealert.core.database.dao.PendingPaymentDao
import pe.yapealert.core.network.ApiException
import pe.yapealert.core.network.YapeAlertApiClient
import pe.yapealert.core.network.dto.PaymentIngestRequest
import java.util.concurrent.TimeUnit

@HiltWorker
class OutboxSyncWorker @AssistedInject constructor(
    @Assisted appContext: Context,
    @Assisted params: WorkerParameters,
    private val pendingPaymentDao: PendingPaymentDao,
    private val apiClient: YapeAlertApiClient
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val now = System.currentTimeMillis()
        pendingPaymentDao.purgeExpiredSecurityCodes(now - THIRTY_MINUTES_MS)
        pendingPaymentDao.pruneOldSent(now - SEVEN_DAYS_MS)

        val batch = pendingPaymentDao.getPendingBatch(limit = 25)
        if (batch.isEmpty()) return Result.success()

        var needsRetry = false
        for (item in batch) {
            val req = PaymentIngestRequest(
                clientEventId = item.clientEventId,
                notificationKeyHash = item.notificationKeyHash,
                textHash = item.textHash,
                contentFingerprint = item.contentFingerprint,
                provider = item.provider,
                amountCents = item.amountCents,
                currency = item.currency,
                senderName = item.senderName,
                securityCode = item.securityCode,
                occurredAtMs = item.occurredAtMs,
                isGroupedSummary = item.isGroupedSummary
            )
            val result = apiClient.ingestPayment(req)
            if (result.isSuccess) {
                pendingPaymentDao.markSentAndClearCode(item.clientEventId)
            } else {
                val err = result.exceptionOrNull()
                if (err is ApiException && err.code in 400..499 && err.code != 408 && err.code != 429) {
                    pendingPaymentDao.markRetry(item.clientEventId, "DEAD_LETTER")
                } else {
                    pendingPaymentDao.markRetry(item.clientEventId, "PENDING")
                    needsRetry = true
                    break
                }
            }
        }
        return if (needsRetry) Result.retry() else Result.success()
    }

    companion object {
        private const val UNIQUE_WORK_NAME = "owner_outbox_sync"
        private const val THIRTY_MINUTES_MS = 30L * 60L * 1000L
        private const val SEVEN_DAYS_MS = 7L * 24L * 60L * 60L * 1000L

        fun enqueue(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = OneTimeWorkRequestBuilder<OutboxSyncWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                UNIQUE_WORK_NAME,
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                request
            )
        }
    }
}
