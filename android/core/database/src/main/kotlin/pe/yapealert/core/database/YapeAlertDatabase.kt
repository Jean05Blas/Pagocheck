package pe.yapealert.core.database

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import pe.yapealert.core.database.dao.DedupDao
import pe.yapealert.core.database.dao.PendingPaymentDao
import pe.yapealert.core.database.dao.ReceivedPaymentDao
import pe.yapealert.core.database.dao.RegexConfigDao
import pe.yapealert.core.database.entity.CachedRegexConfigEntity
import pe.yapealert.core.database.entity.DedupEventEntity
import pe.yapealert.core.database.entity.PendingPaymentEntity
import pe.yapealert.core.database.entity.ReceivedPaymentEntity
import pe.yapealert.core.domain.dedup.DedupPersistence
import pe.yapealert.core.domain.dedup.EventDeduplicator
import javax.inject.Singleton

@Database(
    entities = [
        PendingPaymentEntity::class,
        DedupEventEntity::class,
        ReceivedPaymentEntity::class,
        CachedRegexConfigEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class YapeAlertDatabase : RoomDatabase() {
    abstract fun pendingPaymentDao(): PendingPaymentDao
    abstract fun dedupDao(): DedupDao
    abstract fun receivedPaymentDao(): ReceivedPaymentDao
    abstract fun regexConfigDao(): RegexConfigDao
}

@Module
@InstallIn(SingletonComponent::class)
object DatabaseModule {

    @Provides
    @Singleton
    fun provideDatabase(@ApplicationContext context: Context): YapeAlertDatabase {
        return Room.databaseBuilder(
            context,
            YapeAlertDatabase::class.java,
            "yape_alert.db"
        ).fallbackToDestructiveMigration().build()
    }

    @Provides
    fun providePendingPaymentDao(db: YapeAlertDatabase): PendingPaymentDao = db.pendingPaymentDao()

    @Provides
    fun provideDedupDao(db: YapeAlertDatabase): DedupDao = db.dedupDao()

    @Provides
    fun provideReceivedPaymentDao(db: YapeAlertDatabase): ReceivedPaymentDao = db.receivedPaymentDao()

    @Provides
    fun provideRegexConfigDao(db: YapeAlertDatabase): RegexConfigDao = db.regexConfigDao()

    @Provides
    @Singleton
    fun provideDedupPersistence(dedupDao: DedupDao): DedupPersistence {
        return object : DedupPersistence {
            override suspend fun tryInsert(eventId: String, seenAtMs: Long): Boolean {
                return dedupDao.insertIgnore(DedupEventEntity(eventId, seenAtMs)) != -1L
            }
        }
    }

    @Provides
    @Singleton
    fun provideEventDeduplicator(persistence: DedupPersistence): EventDeduplicator {
        return EventDeduplicator(persistence)
    }
}
