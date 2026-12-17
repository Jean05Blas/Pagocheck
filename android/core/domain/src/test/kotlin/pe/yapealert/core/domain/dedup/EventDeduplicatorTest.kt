package pe.yapealert.core.domain.dedup

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class InMemoryDedupPersistence : DedupPersistence {
    private val seen = mutableSetOf<String>()
    override suspend fun tryInsert(eventId: String, seenAtMs: Long): Boolean {
        return seen.add(eventId)
    }
}

class EventDeduplicatorTest {

    @Test
    fun `ws and fcm racing on same eventId announce exactly once`() = runTest {
        val dedup = EventDeduplicator(InMemoryDedupPersistence())

        val results = (1..20).map {
            async { dedup.shouldAnnounce("evt-race-123", nowMs = 1_700_000_000_000L) }
        }.awaitAll()

        assertEquals(1, results.count { it })
        assertEquals(19, results.count { !it })
    }

    @Test
    fun `different eventIds are both accepted and repeats rejected`() = runTest {
        val dedup = EventDeduplicator(InMemoryDedupPersistence())

        assertTrue(dedup.shouldAnnounce("evt-a"))
        assertTrue(dedup.shouldAnnounce("evt-b"))
        assertFalse(dedup.shouldAnnounce("evt-a"))
        assertFalse(dedup.shouldAnnounce("evt-b"))
    }

    @Test
    fun `blank eventId is rejected`() = runTest {
        val dedup = EventDeduplicator(InMemoryDedupPersistence())
        assertFalse(dedup.shouldAnnounce(""))
        assertFalse(dedup.shouldAnnounce("   "))
    }
}
