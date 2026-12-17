package pe.yapealert.core.database.entity

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "pending_payment_events",
    indices = [Index(value = ["status", "occurredAtMs"])]
)
data class PendingPaymentEntity(
    @PrimaryKey val clientEventId: String,
    val notificationKeyHash: String,
    val textHash: String,
    val contentFingerprint: String,
    val provider: String,
    val amountCents: Long,
    val currency: String,
    val senderName: String,
    /**
     * Transient field wiped to null immediately once ingested or after 30 minutes.
     */
    val securityCode: String?,
    val occurredAtMs: Long,
    val isGroupedSummary: Boolean,
    val status: String, // PENDING | IN_FLIGHT | SENT | DEAD_LETTER
    val retryCount: Int,
    val createdAtMs: Long
)

@Entity(tableName = "dedup_events")
data class DedupEventEntity(
    @PrimaryKey val eventId: String,
    val seenAtMs: Long
)

@Entity(
    tableName = "received_payments",
    indices = [Index(value = ["occurredAtMs"])]
)
data class ReceivedPaymentEntity(
    @PrimaryKey val id: String,
    val provider: String,
    val amountCents: Long,
    val currency: String,
    val senderName: String,
    val occurredAtMs: Long,
    val isGroupedSummary: Boolean
)

@Entity(tableName = "cached_regex_config")
data class CachedRegexConfigEntity(
    @PrimaryKey val id: Int = 1,
    val version: Int,
    val configJson: String,
    val updatedAtMs: Long
)
