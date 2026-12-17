# Plan de QA, Seguridad y Criterios Go/No-Go — Piloto 15 Locales + Despliegue Remoto

Este checklist rige la validación técnica, operativa y de seguridad para el despliegue remoto privado con BD real (PostgreSQL + Redis) y la instalación en los 15 comercios piloto en Perú.

---

## 1. Controles de Seguridad Obligatorios a Verificar

- [ ] **Whitelist de paquetes y firma de apps de pago:** `PaymentNotificationListenerService` rechaza cualquier notificación cuyo `packageName` no pertenezca a la allowlist (`Yape`, `BCP`, `Interbank`, `BBVA`, `Scotiabank`, `BanBif`, etc.) o cuya firma SHA-256 no coincida con los certificados oficiales configurados.
- [ ] **Bloqueo de spoofing local:** App tercera enviando notificación `"Yape! Carlos te envió S/ 80.00"` -> **0%** de detecciones o envíos al backend.
- [ ] **Autenticación HMAC + Anti-Replay (`owner_listener`):**
  - `POST /v1/payments/ingest` sin `X-Signature` o con firma alterada -> `401/403`.
  - Reenvío exacto del mismo request (`X-Nonce` repetido) -> `401`.
  - Request con `X-Timestamp` fuera de ventana (`> 90s` de desfase) -> `401`.
  - Token `owner_web` o `worker_speaker` intentando llamar `POST /v1/payments/ingest` -> `403`.
- [ ] **Seguridad de Acceso Remoto Privado (`OWNER_INVITE_CODE`) y Portal Dueño/Admin:**
  - Si `OWNER_INVITE_CODE` está configurado, `POST /v1/auth/owner/register` sin `invite_code` válido -> `403`.
  - `POST /v1/auth/owner/web-login`: bloqueo `429` tras 5 intentos fallidos de PIN en 5 minutos; solo devuelve `is_superadmin: true` para cuentas autorizadas.
  - `POST /v1/auth/admin/unlock`: bloqueo `429` tras 5 intentos fallidos de `admin_key` en 5 minutos; sin `admin_token` (`adm: true`), `sid: true` o `X-Admin-Key`, `/v1/admin/*` responde `401/403`.
  - `GET /health/ready`: retorna `200` solo cuando PostgreSQL (`SELECT 1`) y Redis (`PING`) responden; `503` si alguno cae.
- [ ] **Seguridad del Código de Seguridad Yape (3 dígitos):**
  - Con `show_security_code = false`, Android NO envía `security_code` y el trabajador muestra `null`/vacío (nunca el texto `"null"`).
  - Con `show_security_code = true`, el trabajador (Android y Web) lo muestra **solo en pantalla** y **NUNCA lo lee en voz alta por TTS**.
  - En backend, `security_code` NO existe como columna en PostgreSQL ni aparece en logs/stdout; solo vive en Redis (`TTL <= 30 min`).
- [ ] **Privacidad Ley N° 29733:**
  - `raw_notification_text` NO se persiste en Postgres ni aparece en `logcat` de release.
  - `GET /v1/payments/today` (trabajador) no expone totales; `GET /v1/payments/summary` devuelve `403` para `worker_speaker`.
- [ ] **QR / Código de Trabajador efímero y revocable:**
  - Código expira a los 5 min (`410`) y se invalida tras el primer uso (`409`); rate-limit `429` tras 5 intentos fallidos.
  - Al revocar trabajador (`DELETE /v1/devices/:id`), su WS cae en `< 2s` (`4001`), deja de recibir FCM y limpia sesión local.
- [ ] **TLS, Pinning y APK Release:**
  - Tráfico remoto 100% sobre `https://` y `wss://`; `allowBackup="false"` en `AndroidManifest.xml`; APK `assembleRelease` probado sin crashes de R8/ProGuard en Gson/Kotlin Serialization, RE2/J, OkHttp, Room y Hilt.

---

## 2. Matriz de Pruebas Funcionales y de Campo

### A. Dispositivos y OEMs Reales (Gama Baja/Media Perú, 2–4 GB RAM, Android 10–15)
| Marca / Capa | Configuración Crítica a Verificar | Resultado Esperado |
| :--- | :--- | :--- |
| **Xiaomi / Redmi / POCO** (MIUI 13–14 / HyperOS) | Autostart ON + Batería "Sin restricciones" + Candado en Recientes + Sin hibernación | NLS y FGS sobreviven > 24h sin morir con pantalla apagada |
| **Samsung** (OneUI 4–7) | App en "Nunca suspendida" + Batería "No restringido" | Sockets y NLS activos sin cortes nocturnos |
| **Motorola** (Android Stock/MyUX) | Ignorar optimización de batería + sin pausa por inactividad | Reconexión automática tras Doze |
| **Huawei / Honor** | Gestión manual de inicio (y verificar presencia de GMS) | Si no tiene GMS, documentar que NO es apto como Trabajador dependiente de FCM |

### B. Captura de Notificaciones Reales, Portal Unificado y Remoto
- [ ] **Yape y Plin Multi-banco:** Yape (con/sin código de seguridad, 2 pagos del mismo monto/pagador en < 1 min con distinto código de seguridad no colisionan en `content_fingerprint`), BCP, Interbank, BBVA, Scotiabank, BanBif; negativos (*"Yapeaste"*, *"Enviaste"*, promos).
- [ ] **Notificación agrupada (`FLAG_GROUP_SUMMARY` / `InboxStyle`):** Simular `"Tienes 3 Yapes nuevos"`: extrae líneas si existen o alerta `"Pagos agrupados en celular del dueño — verificar app"`.
- [ ] **URL remota configurable en APK:** Cambiar URL del servidor en pantalla de configuración Android -> probar `/health` -> registrar dueño, vincular trabajador y recibir pago en vivo sobre HTTPS/WSS.
- [ ] **Portal Web Unificado (`admin-web` servido en mismo origen):** Login Dueño (`owner_phone + pin`) -> ver cobros en vivo por WS (código solo visual) -> generar código pairing -> desbloquear **Modo Admin / Operador** dentro del Dueño con `Admin Key` -> extender suscripción y probar Regex RE2.

### C. Red, Audio, Pantalla Apagada y Watchdog
- [ ] **Dueño y Trabajador offline 5 min:** Cola Room FIFO + regla `> 120s` (*"Pago atrasado de hace X minutos"*); sync delta trabajador sin re-locutar histórico.
- [ ] **Doble canal (WS + FCM) con pantalla bloqueada:** 30 min, 2h y **8h nocturnas** -> **0 lecturas dobles**, latencia p95 <= 4s.
- [ ] **Bluetooth y Audio:** Pre-roll chime 300–500 ms despierta parlante BT en standby; fallback automático a altavoz al apagar BT; banner rojo + vibración + `volume_zero: true` en Vol=0/DND; botones **"Probar sonido"** y **"Repetir último pago"**.
- [ ] **SubscriptionWatchdog:** Gracia 48h (`past_due`) y corte nocturno (`03:00 America/Lima`) a `suspended` con alerta explícita en trabajador (*"Servicio pausado — revisar Yape/Plin manualmente"*).

---

## 3. Criterios de Salida ("Go / No-Go")

| # | Criterio | Meta Obligatoria (Go) | Bloqueante |
| :-: | :--- | :--- | :-: |
| 1 | **Seguridad y Anti-spoofing** | 0% falsos positivos; 100% rechazo HMAC inválido/replay, `invite_code` inválido y brute-force (`429`); 0 fugas de `security_code` en Postgres/logs | Sí |
| 2 | **Smoke Test Remoto** | `node backend/scripts/smoke-remote.mjs <URL_REMOTA>` pasando al 100% contra despliegue real (Postgres + Redis + HTTPS/WSS) | Sí |
| 3 | **Builds y Tests Automatizados** | `backend` (`npm run build && npm test`), `admin-web` (`npm run build`) y `android` (`test`, `assembleDebug`, `assembleRelease`) en verde | Sí |
| 4 | **Confiabilidad en OEMs reales** | >= 98% entregas/locuciones exitosas en prueba continua 24–48h en Xiaomi/Redmi, Samsung y Motorola (incluyendo Doze >2h) | Sí |
| 5 | **Latencia extremo a extremo** | p95 `<= 4 segundos` desde notificación en dueño hasta inicio de voz en trabajador (4G/WiFi normal) | Sí |
| 6 | **Antiduplicados** | 0% pagos duplicados en 100 eventos WS+FCM+reintentos; 0 falsos duplicados cuando cambia `security_code` | Sí |
| 7 | **Pre-piloto en campo** | Validado con >= 2 usuarios no técnicos (wizard OEM + "Probar sonido" + Portal Web Dueño) antes de los 15 locales | Sí |
