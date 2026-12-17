# YapeAlert Voz — Proyecto Android (APK Único)

Aplicación Android multimódulo en **Kotlin + Jetpack Compose + Hilt + Room + RE2/J + OkHttp + FCM** con selector de rol (`Dueño` / `Trabajador`).

## Estructura de Módulos
- `:app` — Shell único, `AndroidManifest.xml`, `assets/rules_v1_fallback.json`, navegación Compose.
- `:core:domain` — Modelos multi-tenant, `PaymentRegexEngine` (Google `RE2/J` anti-ReDoS), `AnnouncementFormatter` (regla `>120s` y prohibición estricta de locutar código de seguridad), `EventDeduplicator`.
- `:core:security` — `HmacSigner` (HMAC-SHA256), `SecureCredentialStore` (`EncryptedSharedPreferences`), `ApkSignatureVerifier` (SHA-256 de apps bancarias).
- `:core:database` — Room (`pending_payment_events` outbox, `dedup_events`, `received_payments`, `cached_regex_config`).
- `:core:network` — DTOs `/v1/*`, `AuthAndHmacInterceptor`, `TokenAuthenticator`, `YapeAlertApiClient`, `RealtimeWebSocketClient`.
- `:feature:onboarding` — Selector de rol, registro dueño, vinculación QR/código trabajador (`CameraX` + `ML Kit`), wizard OEM (`OemHealthChecker`).
- `:feature:owner` — `PaymentNotificationListenerService`, `OwnerForegroundService` (`remoteMessaging`), `OutboxSyncWorker`, `RuleSyncManager`, panel dueño.
- `:feature:worker` — `WorkerFcmService`, `WorkerForegroundService` (`mediaPlayback`), `AudioAnnouncementEngine` (chime BT pre-roll + `TextToSpeech` + `AudioFocus` + `WakeLock`), panel trabajador.

## Requisitos de Compilación
1. **JDK 17** y **Android SDK (API 35 / Compile SDK 35, Min SDK 29)**.
2. **Gradle 8.10.2+** (o abrir `android/` directamente desde Android Studio Ladybug+ para generar `gradlew`).
3. **Firebase (`FCM`):** Colocar `google-services.json` en `android/app/google-services.json` y habilitar el plugin `com.google.gms.google-services` si se compila con push FCM productivo.
4. **URL Backend:** Ajustar `API_BASE_URL` en `android/core/network/build.gradle.kts` (ej. `http://10.0.2.2:3000` para emulador local).

## Tests Unitarios
Una vez instalado JDK 17 + Android SDK/Gradle:
```bash
gradle :core:domain:test :core:security:testDebugUnitTest
```
Incluye pruebas JUnit para:
- `PaymentRegexEngineTest` (Yape + código de seguridad, Plin Interbank/BBVA/Scotiabank/BanBif, exclusión de salientes/spoof/cert mismatch, protección ReDoS con RE2/J).
- `AnnouncementFormatterTest` (formato soles/céntimos, regla `>120s` *"Pago atrasado de hace X minutos"*, garantía de que el código de seguridad de 3 dígitos nunca aparece en el texto TTS).
- `EventDeduplicatorTest` (concurrencia WS vs FCM sin doble locución).
- `HmacSignerTest` (firma `HMAC_SHA256` compatible con `/v1/payments/ingest` y rutas sensibles).
