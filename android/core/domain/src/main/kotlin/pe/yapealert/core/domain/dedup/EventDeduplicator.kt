package pe.yapealert.core.domain.dedup

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Abstraction backed by Room on Android (`INSERT OR IGNORE`) and an in-memory set in unit tests.
 */
interface DedupPersistence {
    /**
     * Inserts [eventId] with [seenAtMs]. Returns true if this is the FIRST time [eventId] is seen,
     * false if it already existed.
     */
    suspend fun tryInsert(eventId: String, seenAtMs: Long): Boolean
}

/**
 * Guarantees atomic deduplication between concurrent WebSocket and FCM High-Priority delivery
 * so the TTS engine announces each payment at most once.
 */
class EventDeduplicator(
    private val persistence: DedupPersistence,
    private val maxCacheEntries: Int = 256
) {
    private val mutex = Mutex()
    private val hotCache = LinkedHashMap<String, Long>(maxCacheEntries, 0.75f, true)

    suspend fun shouldAnnounce(eventId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (eventId.isBlank()) return false
        return mutex.withLock {
            if (hotCache.containsKey(eventId)) {
                return@withLock false
            }
            val inserted = persistence.tryInsert(eventId, nowMs)
            if (inserted) {
                hotCache[eventId] = nowMs
                if (hotCache.size > maxCacheEntries) {
                    val eldest = hotCache.entries.iterator().next().key
                    hotCache.remove(eldest)
                }
            }
            inserted
        }
    }
}
