package pe.yapealert.core.domain.model

import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

object ActiveHoursEvaluator {

    private val limaZone: ZoneId = ZoneId.of("America/Lima")

    fun shouldRelayNow(
        settings: TenantSettings,
        nowMs: Long = System.currentTimeMillis(),
        zoneId: ZoneId = limaZone
    ): Boolean {
        val pauseUntil = settings.quickPauseUntil
        if (!pauseUntil.isNullOrBlank()) {
            val pausedEpoch = runCatching { Instant.parse(pauseUntil).toEpochMilli() }.getOrNull()
            if (pausedEpoch != null && nowMs < pausedEpoch) {
                return false
            }
        }

        val hours = settings.activeHours
        if (!hours.enabled) return true

        val zdt = ZonedDateTime.ofInstant(Instant.ofEpochMilli(nowMs), zoneId)
        val dayOfWeek = zdt.dayOfWeek.value // 1=Mon..7=Sun
        if (hours.days.isNotEmpty() && dayOfWeek !in hours.days) {
            return false
        }

        val startMin = parseHhmmMinutes(hours.startHhmm) ?: return true
        val endMin = parseHhmmMinutes(hours.endHhmm) ?: return true
        val currentMin = zdt.hour * 60 + zdt.minute

        return if (startMin <= endMin) {
            currentMin in startMin..endMin
        } else {
            // Overnight schedule (e.g. 20:00 - 04:00)
            currentMin >= startMin || currentMin <= endMin
        }
    }

    private fun parseHhmmMinutes(hhmm: String): Int? {
        val parts = hhmm.split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }
}
