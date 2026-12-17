package pe.yapealert.core.database.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow
import pe.yapealert.core.database.entity.CachedRegexConfigEntity
import pe.yapealert.core.database.entity.DedupEventEntity
import pe.yapealert.core.database.entity.PendingPaymentEntity
import pe.yapealert.core.database.entity.ReceivedPaymentEntity

@Dao
interface PendingPaymentDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insert(entity: PendingPaymentEntity)

    @Query("SELECT * FROM pending_payment_events WHERE status IN ('PENDING', 'IN_FLIGHT') ORDER BY occurredAtMs ASC LIMIT :limit")
    suspend fun getPendingBatch(limit: Int = 25): List<PendingPaymentEntity>

    @Query("SELECT COUNT(*) FROM pending_payment_events WHERE status IN ('PENDING', 'IN_FLIGHT')")
    fun observePendingCount(): Flow<Int>

    @Query("SELECT * FROM pending_payment_events ORDER BY occurredAtMs DESC LIMIT :limit")
    fun observeRecent(limit: Int = 20): Flow<List<PendingPaymentEntity>>

    @Query("UPDATE pending_payment_events SET status = 'SENT', securityCode = NULL WHERE clientEventId = :clientEventId")
    suspend fun markSentAndClearCode(clientEventId: String)

    @Query("UPDATE pending_payment_events SET status = :status, retryCount = retryCount + 1 WHERE clientEventId = :clientEventId")
    suspend fun markRetry(clientEventId: String, status: String)

    @Query("UPDATE pending_payment_events SET securityCode = NULL WHERE securityCode IS NOT NULL AND createdAtMs < :cutoffMs")
    suspend fun purgeExpiredSecurityCodes(cutoffMs: Long)

    @Query("DELETE FROM pending_payment_events WHERE status = 'SENT' AND createdAtMs < :cutoffMs")
    suspend fun pruneOldSent(cutoffMs: Long)
}

@Dao
interface DedupDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(entity: DedupEventEntity): Long

    @Query("DELETE FROM dedup_events WHERE seenAtMs < :cutoffMs")
    suspend fun pruneOlderThan(cutoffMs: Long)
}

@Dao
interface ReceivedPaymentDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<ReceivedPaymentEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: ReceivedPaymentEntity)

    @Query("SELECT * FROM received_payments WHERE occurredAtMs >= :startOfDayMs ORDER BY occurredAtMs DESC")
    fun observeToday(startOfDayMs: Long): Flow<List<ReceivedPaymentEntity>>

    @Query("SELECT * FROM received_payments ORDER BY occurredAtMs DESC LIMIT 1")
    suspend fun getLatest(): ReceivedPaymentEntity?

    @Query("DELETE FROM received_payments")
    suspend fun clearAll()
}

@Dao
interface RegexConfigDao {
    @Query("SELECT * FROM cached_regex_config WHERE id = 1")
    suspend fun get(): CachedRegexConfigEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun save(entity: CachedRegexConfigEntity)
}
