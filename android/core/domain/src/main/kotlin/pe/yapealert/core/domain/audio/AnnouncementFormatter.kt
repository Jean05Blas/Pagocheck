package pe.yapealert.core.domain.audio

import pe.yapealert.core.domain.model.PaymentEvent
import pe.yapealert.core.domain.model.PaymentProvider
import java.util.Locale

/**
 * Formats incoming payment events into Spanish TTS prompts and screen summaries.
 *
 * SECURITY RULE: The 3-digit Yape security code MUST NEVER be included in spoken TTS output.
 */
object AnnouncementFormatter {

    const val DELAYED_THRESHOLD_MS = 120_000L

    fun formatSpokenText(
        event: PaymentEvent,
        nowMs: Long = System.currentTimeMillis()
    ): String {
        if (event.isGroupedSummary) {
            return "Atención, llegaron pagos agrupados en ${event.provider.spokenName}. Revisar celular del dueño."
        }

        val amountSpeech = formatAmountForSpeech(event.amountCents)
        val sender = event.senderName.trim().ifBlank { "un cliente" }
        val base = "${event.provider.spokenName} de $amountSpeech, de $sender"

        val delayMs = (nowMs - event.occurredAtMs).coerceAtLeast(0L)
        return if (delayMs > DELAYED_THRESHOLD_MS) {
            val minutes = (delayMs / 60_000L).coerceAtLeast(1L)
            val unit = if (minutes == 1L) "minuto" else "minutos"
            "Pago atrasado de hace $minutes $unit: $base"
        } else {
            base
        }
    }

    fun formatGroupedSummarySpoken(provider: PaymentProvider): String =
        "Atención, llegaron pagos agrupados en ${provider.spokenName}. Revisar celular del dueño."

    fun formatAmountForSpeech(amountCents: Long): String {
        val soles = amountCents / 100L
        val cents = (amountCents % 100L).toInt()
        val solWord = if (soles == 1L) "sol" else "soles"
        return if (cents == 0) {
            "$soles $solWord"
        } else {
            val centWord = if (cents == 1) "céntimo" else "céntimos"
            "$soles $solWord con $cents $centWord"
        }
    }

    fun formatCurrencyDisplay(amountCents: Long): String {
        val soles = amountCents / 100L
        val cents = (amountCents % 100L).toInt()
        return String.format(Locale.US, "S/ %d.%02d", soles, cents)
    }
}
