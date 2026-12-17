package pe.yapealert.core.domain.parser

import com.google.re2j.Matcher
import com.google.re2j.Pattern
import com.google.re2j.PatternSyntaxException
import pe.yapealert.core.domain.model.AllowedPackage
import pe.yapealert.core.domain.model.GroupRef
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.RegexConfig
import pe.yapealert.core.domain.model.RegexRule
import java.math.BigDecimal
import java.math.RoundingMode

data class RawNotificationInput(
    val packageName: String,
    val title: String,
    val body: String,
    val occurredAtMs: Long,
    val certSha256: String? = null,
    val isGroupedSummary: Boolean = false
)

sealed interface ParseResult {
    data class Matched(
        val provider: PaymentProvider,
        val amountCents: Long,
        val currency: String,
        val senderName: String,
        val securityCode: String?,
        val ruleId: String
    ) : ParseResult

    data class GroupedSummary(
        val provider: PaymentProvider
    ) : ParseResult

    data class Ignored(val reason: String) : ParseResult

    data class UnmatchedCandidate(
        val provider: PaymentProvider,
        val redactedPreview: String
    ) : ParseResult
}

/**
 * ReDoS-safe payment notification parser powered by Google RE2/J (linear O(n) execution).
 * Supports both positional (Index) and RE2 named capturing groups (?P<name>...) in groups_map.
 */
class PaymentRegexEngine(config: RegexConfig) {

    private data class CompiledRule(
        val rule: RegexRule,
        val pattern: Pattern
    )

    val version: Int = config.version
    private val allowedByPackage: Map<String, AllowedPackage> =
        config.allowedPackages.associateBy { it.packageName }

    private val ignorePatterns: List<Pattern> = config.ignorePatterns.mapNotNull { compileSafe(it) }
    private val groupedHintPattern: Pattern =
        Pattern.compile("(?i)(tienes\\s+\\d+\\s+(yapes?|plins?|notificaciones)|\\d+\\s+pagos?\\s+nuevos?)")
    private val moneyHintPattern: Pattern =
        Pattern.compile("(?i)(s/|pen|yape|plin|pag[oó]|envi[oó]|recibiste|transferencia)")

    private val compiledRules: List<CompiledRule> = config.rules
        .sortedBy { it.priority }
        .mapNotNull { rule ->
            compileSafe(rule.pattern)?.let { CompiledRule(rule, it) }
        }

    fun parse(
        input: RawNotificationInput,
        includeSecurityCode: Boolean
    ): ParseResult {
        val allowed = allowedByPackage[input.packageName]
            ?: return ParseResult.Ignored("package_not_allowed")

        if (allowed.certSha256s.isNotEmpty()) {
            val cert = input.certSha256?.lowercase()
            if (cert == null || allowed.certSha256s.none { it.equals(cert, ignoreCase = true) }) {
                return ParseResult.Ignored("cert_mismatch")
            }
        }

        val normalizedBody = normalizeText(input.body).take(MAX_INPUT_CHARS)
        val combined = normalizeText("${input.title} ${input.body}").take(MAX_INPUT_CHARS)
        if (combined.isBlank()) {
            return ParseResult.Ignored("empty_text")
        }

        val defaultProvider = PaymentProvider.fromWire(allowed.provider)

        if (input.isGroupedSummary || groupedHintPattern.matcher(combined).find()) {
            return ParseResult.GroupedSummary(defaultProvider)
        }

        for (ignore in ignorePatterns) {
            if (ignore.matcher(combined).find()) {
                return ParseResult.Ignored("matched_ignore_pattern")
            }
        }

        val matchingRules = compiledRules.filter {
            it.rule.packageName == "*" || it.rule.packageName == input.packageName
        }

        // Evaluate body first (avoids title prefix breaking anchored ^(?P<sender>...) rules),
        // then fall back to combined title+body if needed.
        val candidates = listOf(normalizedBody, combined).filter { it.isNotBlank() }.distinct()

        for (compiled in matchingRules) {
            for (text in candidates) {
                val matcher = compiled.pattern.matcher(text)
                if (!matcher.find()) continue

                val groups = compiled.rule.groupsMap
                val amountRaw = groups["amount"]?.let { safeGroup(matcher, it) } ?: continue
                val amountCents = parseAmountToCents(amountRaw) ?: continue

                val senderPrimary = groups["sender"]?.let { safeGroup(matcher, it) }?.trim()
                val senderAlt = groups["sender_alt"]?.let { safeGroup(matcher, it) }?.trim()
                val senderRaw = (senderPrimary?.takeIf { it.isNotBlank() }
                    ?: senderAlt?.takeIf { it.isNotBlank() }
                    ?: "Cliente")
                    .take(80)

                val rawCode = if (includeSecurityCode) {
                    groups["security_code"]?.let { safeGroup(matcher, it) }
                        ?.filter { it.isDigit() }
                        ?.takeIf { it.length in 3..6 }
                } else {
                    null
                }

                return ParseResult.Matched(
                    provider = PaymentProvider.fromWire(compiled.rule.provider),
                    amountCents = amountCents,
                    currency = "PEN",
                    senderName = senderRaw,
                    securityCode = rawCode,
                    ruleId = compiled.rule.id
                )
            }
        }

        return if (moneyHintPattern.matcher(combined).find()) {
            ParseResult.UnmatchedCandidate(
                provider = defaultProvider,
                redactedPreview = redactForTelemetry(combined)
            )
        } else {
            ParseResult.Ignored("non_payment_notification")
        }
    }

    private fun safeGroup(matcher: Matcher, ref: GroupRef): String? {
        return try {
            when (ref) {
                is GroupRef.Index -> {
                    if (ref.index in 0..matcher.groupCount()) matcher.group(ref.index) else null
                }
                is GroupRef.Named -> {
                    matcher.group(ref.name)
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        const val MAX_INPUT_CHARS = 512

        fun compileSafe(regex: String): Pattern? {
            return try {
                Pattern.compile(regex)
            } catch (_: PatternSyntaxException) {
                null
            }
        }

        fun normalizeText(raw: String): String =
            raw.replace('\n', ' ')
                .replace('\r', ' ')
                .replace(Regex("\\s+"), " ")
                .trim()

        /**
         * Parses Peruvian currency strings such as "15.50", "1,250.00", "20" into cents.
         */
        fun parseAmountToCents(rawAmount: String): Long? {
            val cleaned = rawAmount
                .replace("S/", "", ignoreCase = true)
                .replace("PEN", "", ignoreCase = true)
                .replace(",", "")
                .trim()
            if (cleaned.isEmpty()) return null
            return try {
                val decimal = BigDecimal(cleaned)
                if (decimal <= BigDecimal.ZERO) return null
                decimal.multiply(BigDecimal(100))
                    .setScale(0, RoundingMode.HALF_UP)
                    .longValueExact()
            } catch (_: Exception) {
                null
            }
        }

        /**
         * Privacy-preserving redaction compliant with Peru Ley 29733:
         * strips numbers and capitalized words before any optional diagnostic report.
         */
        fun redactForTelemetry(text: String): String {
            return text
                .replace(Regex("\\d"), "#")
                .replace(Regex("\\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}\\b"), "Xxxx")
        }
    }
}
