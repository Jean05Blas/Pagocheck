package pe.yapealert.core.domain.parser

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import pe.yapealert.core.domain.model.AllowedPackage
import pe.yapealert.core.domain.model.GroupRef
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.RegexConfig
import pe.yapealert.core.domain.model.RegexRule

class PaymentRegexEngineTest {

    private fun defaultConfig(certPinned: Boolean = false): RegexConfig {
        val yapeCerts = if (certPinned) listOf("deadbeef1234") else emptyList()
        return RegexConfig(
            version = 1,
            allowedPackages = listOf(
                AllowedPackage("com.bcp.innovacxion.yapeapp", "yape", yapeCerts),
                AllowedPackage("pe.com.interbank", "plin_ibk"),
                AllowedPackage("com.bbva.nxt_peru", "plin_bbva"),
                AllowedPackage("com.bcp.bank.bcp", "plin_bcp"),
                AllowedPackage("pe.com.scotiabank.blpm.android.client", "plin_scotia"),
                AllowedPackage("pe.com.banBifBanking.icBanking.androidUI", "plin_banbif")
            ),
            ignorePatterns = listOf(
                "(?i)(enviaste|yapeaste|plineaste|transferiste|pagaste|realiza(ste)? un pago)",
                "(?i)(promoci[oó]n|descuento|gana|sorteo|cr[eé]dito)"
            ),
            rules = listOf(
                RegexRule(
                    id = "yape_with_code_v1",
                    provider = "yape",
                    packageName = "com.bcp.innovacxion.yapeapp",
                    pattern = "(?i)(?:confirmaci[oó]n de pago\\s+)?(.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*([0-9,]+(?:\\.\\d{1,2})?)\\.?(?:\\s+El\\s+c[oó]d\\.\\s*de\\s+seguridad\\s+es:?\\s*(\\d{3,6}))?",
                    groupsMap = mapOf(
                        "sender" to GroupRef.Index(1),
                        "amount" to GroupRef.Index(2),
                        "security_code" to GroupRef.Index(3)
                    ),
                    priority = 10
                ),
                RegexRule(
                    id = "yape_te_yapeo_v1",
                    provider = "yape",
                    packageName = "com.bcp.innovacxion.yapeapp",
                    pattern = "(?i)¡?te\\s+yape[oó]\\s+(.+?)\\s+S/\\s*([0-9,]+(?:\\.\\d{1,2})?)(?:.*c[oó]d(?:igo)?\\s*(?:de\\s*seguridad)?\\s*:?\\s*(\\d{3,6}))?",
                    groupsMap = mapOf(
                        "sender" to GroupRef.Index(1),
                        "amount" to GroupRef.Index(2),
                        "security_code" to GroupRef.Index(3)
                    ),
                    priority = 20
                ),
                RegexRule(
                    id = "plin_ibk_v1",
                    provider = "plin_ibk",
                    packageName = "pe.com.interbank",
                    pattern = "(?i)(?:recibiste\\s+un\\s+plin\\s+de|te\\s+pline[oó])\\s+(.+?)\\s+(?:por\\s+)?S/\\s*([0-9,]+(?:\\.\\d{1,2})?)",
                    groupsMap = mapOf("sender" to GroupRef.Index(1), "amount" to GroupRef.Index(2)),
                    priority = 10
                ),
                RegexRule(
                    id = "plin_bbva_v1",
                    provider = "plin_bbva",
                    packageName = "com.bbva.nxt_peru",
                    pattern = "(?i)(.+?)\\s+te\\s+(?:ha\\s+)?plineado\\s+S/\\s*([0-9,]+(?:\\.\\d{1,2})?)",
                    groupsMap = mapOf("sender" to GroupRef.Index(1), "amount" to GroupRef.Index(2)),
                    priority = 10
                ),
                RegexRule(
                    id = "plin_scotia_v1",
                    provider = "plin_scotia",
                    packageName = "pe.com.scotiabank.blpm.android.client",
                    pattern = "(?i)recibiste\\s+S/\\s*([0-9,]+(?:\\.\\d{1,2})?)\\s+de\\s+(.+?)\\s+v[ií]a\\s+plin",
                    groupsMap = mapOf("amount" to GroupRef.Index(1), "sender" to GroupRef.Index(2)),
                    priority = 10
                ),
                RegexRule(
                    id = "plin_banbif_v1",
                    provider = "plin_banbif",
                    packageName = "pe.com.banBifBanking.icBanking.androidUI",
                    pattern = "(?i)plin\\s+recibido\\s+de\\s+(.+?)\\s+por\\s+S/\\s*([0-9,]+(?:\\.\\d{1,2})?)",
                    groupsMap = mapOf("sender" to GroupRef.Index(1), "amount" to GroupRef.Index(2)),
                    priority = 10
                )
            )
        )
    }

    @Test
    fun `deserializes mixed integer and named string groups_map from backend`() {
        val rawJson = """
            {
              "version": 2,
              "allowed_packages": [
                {"package_name": "com.bcp.innovacxion.yapeapp", "provider": "yape", "cert_sha256s": []},
                {"package_name": "pe.com.interbank", "provider": "plin_ibk", "cert_sha256s": []}
              ],
              "ignore_patterns": [],
              "rules": [
                {
                  "id": "backend_yape_named",
                  "provider": "yape",
                  "package_name": "com.bcp.innovacxion.yapeapp",
                  "pattern": "(?i)^(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*(?P<amount>[0-9]+(?:\\.[0-9]{1,2})?).*?c[oó]d\\.\\s*de\\s*seguridad\\s*es:\\s*(?P<security_code>[0-9]{3})",
                  "groups_map": {"sender": "sender", "amount": "amount", "security_code": "security_code"},
                  "priority": 5
                },
                {
                  "id": "backend_ibk_named_alt",
                  "provider": "plin_ibk",
                  "package_name": "pe.com.interbank",
                  "pattern": "(?i)(?:recibiste\\s+un\\s+plin\\s+de\\s+|(?P<sender>.+?)\\s+te\\s+pline[oó]\\s+)(?:(?P<sender_alt>.+?)\\s+)?por\\s+S/\\s*(?P<amount>[0-9]+(?:\\.[0-9]{1,2})?)",
                  "groups_map": {"sender": "sender", "sender_alt": "sender_alt", "amount": "amount"},
                  "priority": 40
                },
                {
                  "id": "fallback_indexed",
                  "provider": "plin_ibk",
                  "package_name": "pe.com.interbank",
                  "pattern": "(?i)(.+)\\s+te\\s+envi[oó]\\s+S/\\s*([0-9.]+)",
                  "groups_map": {"sender": 1, "amount": 2},
                  "priority": 90
                }
              ]
            }
        """.trimIndent()

        val config = Json { ignoreUnknownKeys = true }.decodeFromString(RegexConfig.serializer(), rawJson)
        val engine = PaymentRegexEngine(config)

        val yape = engine.parse(
            RawNotificationInput(
                packageName = "com.bcp.innovacxion.yapeapp",
                title = "Confirmación de Pago",
                body = "Juan Pérez te envió un pago por S/ 32.50. El cód. de seguridad es: 614",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        ) as ParseResult.Matched
        assertEquals(3250L, yape.amountCents)
        assertEquals("Juan Pérez", yape.senderName)
        assertEquals("614", yape.securityCode)

        val ibkAlt = engine.parse(
            RawNotificationInput(
                packageName = "pe.com.interbank",
                title = "Interbank",
                body = "Recibiste un Plin de Rosa Flores por S/ 19.00",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = false
        ) as ParseResult.Matched
        assertEquals(1900L, ibkAlt.amountCents)
        assertEquals("Rosa Flores", ibkAlt.senderName)
    }

    @Test
    fun `parses yape notification with security code when enabled`() {
        val engine = PaymentRegexEngine(defaultConfig())
        val res = engine.parse(
            RawNotificationInput(
                packageName = "com.bcp.innovacxion.yapeapp",
                title = "Confirmación de Pago",
                body = "Juan Pérez te envió un pago por S/ 15.50. El cód. de seguridad es: 482",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        )

        assertTrue(res is ParseResult.Matched)
        val matched = res as ParseResult.Matched
        assertEquals(PaymentProvider.YAPE, matched.provider)
        assertEquals(1550L, matched.amountCents)
        assertEquals("Juan Pérez", matched.senderName)
        assertEquals("482", matched.securityCode)
    }

    @Test
    fun `strips security code when owner toggle is off`() {
        val engine = PaymentRegexEngine(defaultConfig())
        val res = engine.parse(
            RawNotificationInput(
                packageName = "com.bcp.innovacxion.yapeapp",
                title = "Confirmación de Pago",
                body = "María Gómez te envió un pago por S/ 1,250.00. El cód. de seguridad es: 917",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = false
        )

        val matched = res as ParseResult.Matched
        assertEquals(125000L, matched.amountCents)
        assertNull(matched.securityCode)
    }

    @Test
    fun `parses plin across interbank, bbva, scotiabank, and banbif`() {
        val engine = PaymentRegexEngine(defaultConfig())

        val ibk = engine.parse(
            RawNotificationInput(
                packageName = "pe.com.interbank",
                title = "Interbank",
                body = "Recibiste un Plin de Carlos Ruiz por S/ 24.00",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        ) as ParseResult.Matched
        assertEquals(PaymentProvider.PLIN_IBK, ibk.provider)
        assertEquals(2400L, ibk.amountCents)
        assertEquals("Carlos Ruiz", ibk.senderName)

        val bbva = engine.parse(
            RawNotificationInput(
                packageName = "com.bbva.nxt_peru",
                title = "BBVA Perú",
                body = "Ana Torres te ha plineado S/ 8.90",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        ) as ParseResult.Matched
        assertEquals(PaymentProvider.PLIN_BBVA, bbva.provider)
        assertEquals(890L, bbva.amountCents)

        val scotia = engine.parse(
            RawNotificationInput(
                packageName = "pe.com.scotiabank.blpm.android.client",
                title = "Scotiabank",
                body = "Recibiste S/ 100 de Luis Vega vía Plin",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        ) as ParseResult.Matched
        assertEquals(PaymentProvider.PLIN_SCOTIA, scotia.provider)
        assertEquals(10000L, scotia.amountCents)
        assertEquals("Luis Vega", scotia.senderName)

        val banbif = engine.parse(
            RawNotificationInput(
                packageName = "pe.com.banBifBanking.icBanking.androidUI",
                title = "BanBif",
                body = "Plin recibido de Rosa Díaz por S/ 45.20",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        ) as ParseResult.Matched
        assertEquals(PaymentProvider.PLIN_BANBIF, banbif.provider)
        assertEquals(4520L, banbif.amountCents)
    }

    @Test
    fun `ignores outgoing payments, spoofed packages, and cert mismatch`() {
        val engine = PaymentRegexEngine(defaultConfig(certPinned = true))

        val outgoing = engine.parse(
            RawNotificationInput(
                packageName = "pe.com.interbank",
                title = "Interbank",
                body = "Yapeaste S/ 30.00 a Pedro",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        )
        assertTrue(outgoing is ParseResult.Ignored)

        val spoofed = engine.parse(
            RawNotificationInput(
                packageName = "com.fake.notification",
                title = "Yape",
                body = "Juan te envió un pago por S/ 50.00",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = true
        )
        assertEquals(ParseResult.Ignored("package_not_allowed"), spoofed)

        val badCert = engine.parse(
            RawNotificationInput(
                packageName = "com.bcp.innovacxion.yapeapp",
                title = "Yape",
                body = "Juan te envió un pago por S/ 50.00",
                occurredAtMs = 1_700_000_000_000L,
                certSha256 = "cafebabe"
            ),
            includeSecurityCode = true
        )
        assertEquals(ParseResult.Ignored("cert_mismatch"), badCert)
    }

    @Test
    fun `detects grouped notification summaries`() {
        val engine = PaymentRegexEngine(defaultConfig())
        val summary = engine.parse(
            RawNotificationInput(
                packageName = "com.bcp.innovacxion.yapeapp",
                title = "Yape",
                body = "Tienes 3 Yapes nuevos",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = false
        )
        assertEquals(ParseResult.GroupedSummary(PaymentProvider.YAPE), summary)
    }

    @Test
    fun `re2j prevents catastrophic backtracking on adversarial input`() {
        val evilConfig = RegexConfig(
            version = 1,
            allowedPackages = listOf(AllowedPackage("com.bcp.innovacxion.yapeapp", "yape")),
            rules = listOf(
                RegexRule(
                    id = "evil",
                    provider = "yape",
                    packageName = "com.bcp.innovacxion.yapeapp",
                    pattern = "(a+)+b",
                    groupsMap = mapOf("sender" to GroupRef.Index(1), "amount" to GroupRef.Index(2)),
                    priority = 1
                )
            )
        )
        val engine = PaymentRegexEngine(evilConfig)
        val startNs = System.nanoTime()
        engine.parse(
            RawNotificationInput(
                packageName = "com.bcp.innovacxion.yapeapp",
                title = "Yape",
                body = "a".repeat(400) + "c",
                occurredAtMs = 1_700_000_000_000L
            ),
            includeSecurityCode = false
        )
        val elapsedMs = (System.nanoTime() - startNs) / 1_000_000L
        assertTrue("RE2/J must finish in <100ms, took ${elapsedMs}ms", elapsedMs < 100L)
    }
}
