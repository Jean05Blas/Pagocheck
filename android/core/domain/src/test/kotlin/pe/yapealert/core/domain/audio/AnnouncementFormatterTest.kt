package pe.yapealert.core.domain.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider

class AnnouncementFormatterTest {

    @Test
    fun `formats live payment naturally and NEVER includes 3-digit security code`() {
        val now = 1_700_000_050_000L
        val event = PaymentEvent(
            id = "evt-1",
            provider = PaymentProvider.YAPE,
            amountCents = 1550L,
            senderName = "Juan Pérez",
            securityCode = "739",
            occurredAtMs = now - 5_000L
        )

        val spoken = AnnouncementFormatter.formatSpokenText(event, nowMs = now)
        assertEquals("Yape de 15 soles con 50 céntimos, de Juan Pérez", spoken)
        assertFalse("Security code must NEVER be spoken aloud", spoken.contains("739"))
    }

    @Test
    fun `formats exact soles without centimos`() {
        val now = 1_700_000_000_000L
        val event = PaymentEvent(
            id = "evt-2",
            provider = PaymentProvider.PLIN_IBK,
            amountCents = 2000L,
            senderName = "María",
            securityCode = "123",
            occurredAtMs = now - 10_000L
        )

        val spoken = AnnouncementFormatter.formatSpokenText(event, nowMs = now)
        assertEquals("Plin de 20 soles, de María", spoken)
        assertFalse(spoken.contains("123"))
    }

    @Test
    fun `prepends delayed warning when payment arrives after 120 seconds`() {
        val now = 1_700_000_300_000L
        val event = PaymentEvent(
            id = "evt-3",
            provider = PaymentProvider.PLIN_BBVA,
            amountCents = 4200L,
            senderName = "Carlos",
            securityCode = "456",
            occurredAtMs = now - 185_000L // ~3 min ago (> 120s)
        )

        val spoken = AnnouncementFormatter.formatSpokenText(event, nowMs = now)
        assertTrue(spoken.startsWith("Pago atrasado de hace 3 minutos:"))
        assertTrue(spoken.contains("Plin de 42 soles, de Carlos"))
        assertFalse(spoken.contains("456"))
    }

    @Test
    fun `does not mark delayed at exactly 120 seconds`() {
        val now = 1_700_000_300_000L
        val event = PaymentEvent(
            id = "evt-4",
            provider = PaymentProvider.YAPE,
            amountCents = 100L,
            senderName = "Ana",
            occurredAtMs = now - 120_000L
        )

        val spoken = AnnouncementFormatter.formatSpokenText(event, nowMs = now)
        assertEquals("Yape de 1 sol, de Ana", spoken)
    }

    @Test
    fun `formats grouped summary alert`() {
        val event = PaymentEvent(
            id = "evt-5",
            provider = PaymentProvider.YAPE,
            amountCents = 0L,
            senderName = "",
            occurredAtMs = 1_700_000_000_000L,
            isGroupedSummary = true
        )

        val spoken = AnnouncementFormatter.formatSpokenText(event)
        assertTrue(spoken.contains("pagos agrupados"))
        assertTrue(spoken.contains("Revisar celular del dueño"))
    }
}
