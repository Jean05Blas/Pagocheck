# Contrato Compartido de API — Sistema de Alertas por Voz Yape/Plin

Este documento define el contrato único de integración entre **`backend/` (Fastify + PostgreSQL + Redis + FCM)**, **`android/` (APK único Dueño/Trabajador + Admin desbloqueable)** y **`admin-web/` (Portal Web Unificado: Dueño + Admin integrado + Vista Caja opcional)**.

---

## 1. Reglas de Seguridad y Privacidad Transversales

1. **Regla estricta de Código de Seguridad Yape (3 dígitos):**
   - Solo se extrae y envía si el dueño activó `show_security_code = true`.
   - **Nunca se lee en voz alta por TTS** en el dispositivo trabajador (solo se muestra visualmente en pantalla).
   - **Nunca se persiste de forma permanente en PostgreSQL ni en logs**; en el backend solo puede vivir de forma efímera en Redis (`TTL <= 30 min`, ej. `1800s`) para consulta de cobros inmediatos.
2. **Privacidad y Minimización (Ley N° 29733 — Perú):**
   - Nunca almacenar `raw_notification_text` en Postgres ni en logs.
   - Todo el tráfico debe usar **HTTPS / WSS (TLS 1.2+ / 1.3)** en producción (`cleartextTrafficPermitted="false"` en Android para despliegues productivos/remotos).
   - Aislamiento multi-tenant estricto: `tenant_id`, `branch_id` y `register_id` se extraen **únicamente del JWT verificado**, nunca de parámetros enviados en el body o query por el cliente.
3. **Almacenamiento de secretos en Android:**
   - `access_token`, `refresh_token`, `device_secret` y la URL del servidor configurada en runtime deben guardarse en `EncryptedSharedPreferences` / Android Keystore (`android:allowBackup="false"`).

---

## 2. Autenticación, Headers y Firma HMAC-SHA256

### 2.1 JWT (`Authorization: Bearer <jwt>`)
Claims del `access_token`:
```json
{
  "sub": "<device_id_or_user_id>",
  "tid": "<tenant_id>",
  "bid": "<branch_id>",
  "rid": "<register_id>",
  "role": "owner_listener" | "owner_web" | "worker_speaker",
  "sid": false,
  "adm": false,
  "jti": "<uuid>",
  "iat": 1734200000,
  "exp": 1734201800
}
```
- `sid` (`is_superadmin`): presente (`true`) cuando el dueño tiene privilegio superadmin (`users.is_superadmin = true` o teléfono en `ADMIN_OWNER_PHONES`).
- `adm`: presente (`true`) en el `admin_token` emitido por `POST /v1/auth/admin/unlock`.

### 2.2 Política `owner_listener` vs `owner_web` y Firma HMAC-SHA256
- **`POST /v1/payments/ingest`:** Exige **estrictamente** `role === "owner_listener"` + firma **HMAC-SHA256** (`owner_web` nunca puede ingestar cobros).
- **Rutas de gestión del Dueño** (`POST /v1/pairing-codes`, `DELETE /v1/devices/:id`, `PATCH /v1/tenant/settings`, `GET /v1/devices`, `GET /v1/payments/summary`):
  - Aceptan tanto `owner_listener` como `owner_web`.
  - Si `role === "owner_listener"`, las rutas sensibles (`/v1/pairing-codes`, `/v1/devices/:id`, `/v1/tenant/settings`) **exigen firma HMAC-SHA256**.
  - Si `role === "owner_web"` (sesión web autenticada con teléfono + PIN), no se exige `device_secret` de Keystore; la validación de PIN en body/header y rate-limit sigue aplicando cuando corresponda.

**Headers HMAC requeridos para `owner_listener`:**
- `Authorization: Bearer <jwt>`
- `X-Device-Id: <device_id>` (debe coincidir con `jwt.sub`)
- `X-Timestamp: <epoch_ms>` (ventana permitida: `±90_000 ms` respecto al reloj del servidor)
- `X-Nonce: <uuid_v4>` (único por request; cacheado en Redis con `TTL >= 180s` para bloquear replay attacks)
- `X-Signature: <hex_lowercase>`

**Fórmula canónica del mensaje a firmar:**
```text
CANONICAL = METHOD + "|" + PATH + "|" + TIMESTAMP + "|" + NONCE + "|" + SHA256_HEX(RAW_BODY)
X-Signature = HMAC_SHA256_HEX(device_secret, CANONICAL)
```

### 2.3 Validación de PIN del Dueño y Rate-Limiting
- `POST /v1/pairing-codes` y `PATCH /v1/tenant/settings` validan `pin` en el body (4 dígitos, verificado contra `scrypt` en servidor).
- `DELETE /v1/devices/:id` valida `X-Owner-Pin: <4_digits>`.
- **Rate-limiting obligatorio:** Máx. 5 intentos fallidos / 5 min (`429 Too Many Requests`, `Retry-After: 300`) en `verifyOwnerPin`, `POST /v1/auth/owner/web-login`, `POST /v1/auth/admin/unlock` y `POST /v1/auth/worker/pair`.

### 2.4 Autenticación Admin (`/v1/admin/*`)
`authenticateAdmin` autoriza si se cumple **cualquiera** de estas condiciones:
1. Header `X-Admin-Key: <ADMIN_API_KEY>` válido (comparación en tiempo constante `timingSafeEqual`).
2. `Authorization: Bearer <jwt>` válido con `adm === true` (obtenido vía `POST /v1/auth/admin/unlock`) o `sid === true` (`is_superadmin`).

---

## 3. Endpoints Públicos, Salud y de Dispositivo (`/health*`, `/v1/*`)

### 3.0 Health Checks
- `GET /health` -> `{ "status": "ok", "storage": "postgres" | "memory", "timestamp": "..." }` (`200`).
- `GET /health/ready` -> Ejecuta `SELECT 1` en PostgreSQL y `PING` en Redis (o reporta `memory` si `STORAGE_DRIVER=memory`). Devuelve `200` si todo responde o **`503 Service Unavailable`** si falla BD o Redis.

### 3.1 Registro, Web Login y Desbloqueo Admin
#### `POST /v1/auth/owner/register`
Registra un nuevo comercio (onboarding) con su primer `branch` ("Principal"), `register` ("Caja 1") y dispositivo dueño.
- Si `OWNER_INVITE_CODE` está definido en el servidor remoto, **`invite_code` es obligatorio** y debe coincidir exactamente (`403 Forbidden` si falta o es incorrecto).
- **Request:**
```json
{
  "business_name": "Bodega Don Pepe",
  "owner_phone": "+51999888777",
  "pin": "1234",
  "device_name": "Redmi Note 12",
  "android_id_hash": "a1b2c3...",
  "invite_code": "PILOTO2026"
}
```
- **Response (`201 Created`):**
```json
{
  "tenant_id": "uuid",
  "branch_id": "uuid",
  "register_id": "uuid",
  "device_id": "uuid",
  "access_token": "jwt",
  "refresh_token": "opaque_token",
  "device_secret": "hex_256bit_secret"
}
```

#### `POST /v1/auth/owner/web-login`
Inicia sesión del dueño desde navegador (`admin-web`) usando celular + PIN de 4 dígitos (rate-limit 5 intentos / 5 min -> `429`).
- **Request:** `{ "owner_phone": "+51999888777", "pin": "1234" }`
- **Response (`200 OK`):**
```json
{
  "tenant_id": "uuid",
  "branch_id": "uuid",
  "register_id": "uuid",
  "business_name": "Bodega Don Pepe",
  "is_superadmin": false,
  "access_token": "jwt_role_owner_web",
  "refresh_token": "opaque_token"
}
```

#### `POST /v1/auth/admin/unlock` *(Requiere `Authorization: Bearer <owner_listener|owner_web>`)*
Desbloquea el módulo Admin integrado dentro de la app Dueño (Android o Web) validando `ADMIN_API_KEY` con `timingSafeEqual` (rate-limit 5 intentos / 5 min -> `429`).
- **Request:** `{ "admin_key": "..." }`
- **Response (`200 OK`):**
```json
{
  "admin_authorized": true,
  "admin_token": "jwt_with_adm_true"
}
```

#### `POST /v1/auth/refresh`
- **Request:** `{ "refresh_token": "..." }`
- **Response (`200 OK`):** `{ "access_token": "jwt", "refresh_token": "new_opaque_token" }`

---

### 3.2 Vinculación y Gestión de Trabajadores
#### `POST /v1/pairing-codes` *(Dueño `owner_listener|owner_web` + PIN; + HMAC si `owner_listener`)*
Genera un código corto de un solo uso (6 caracteres, TTL 5 min).
- **Request:** `{ "pin": "1234" }`
- **Response (`201 Created`):**
```json
{
  "code": "A7K9M2",
  "qr_payload": "{\"v\":1,\"code\":\"A7K9M2\"}",
  "expires_at": "2026-12-16T15:00:00.000Z"
}
```

#### `POST /v1/auth/worker/pair` *(Público con pairing code válido; rate-limit 5 intentos / 5 min -> `429`)*
- **Request:**
```json
{
  "code": "A7K9M2",
  "device_name": "Samsung A14 Caja",
  "android_id_hash": "d4e5f6..."
}
```
- **Response (`201 Created`):**
```json
{
  "tenant_id": "uuid",
  "branch_id": "uuid",
  "register_id": "uuid",
  "device_id": "uuid",
  "access_token": "jwt",
  "refresh_token": "opaque_token",
  "business_name": "Bodega Don Pepe"
}
```
- **Errores esperados:** `404` inválido, `409` ya usado, `410` expirado, `403` límite máximo de trabajadores, `429` rate limit.

#### `GET /v1/devices` *(Dueño `owner_listener|owner_web`)*
Lista dispositivos vinculados al `tenant_id` (activos y revocados recientes).

#### `DELETE /v1/devices/:id` *(Dueño `owner_listener|owner_web` + `X-Owner-Pin`; + HMAC si `owner_listener`)*
Revoca instantáneamente un dispositivo trabajador (marca `is_revoked = true`, guarda `revoked:dev:{id}` en Redis, cierra WS con código `4001` y emite evento `device.revoked`).

---

### 3.3 Configuración del Comercio y Reglas Regex
#### `PATCH /v1/tenant/settings` *(Dueño `owner_listener|owner_web` + PIN; + HMAC si `owner_listener`)*
- **Request:**
```json
{
  "pin": "1234",
  "active_hours": {
    "enabled": true,
    "days": [1, 2, 3, 4, 5, 6, 7],
    "start_hhmm": "07:00",
    "end_hhmm": "22:30"
  },
  "show_security_code": true,
  "quick_pause_until": null
}
```

#### `GET /v1/regex-rules?since_version=0` *(Dispositivo/Sesión autenticada)*
Entrega allowlist de paquetes + certificados SHA-256, patrones de descarte y reglas Regex ordenadas por prioridad. `groups_map` soporta valores `string` (grupos nombrados RE2) o `number` (grupos posicionales).

---

### 3.4 Ingesta de Pagos, Heartbeat e Historial
#### `POST /v1/payments/ingest` *(SOLO `owner_listener` + JWT + HMAC)*
- **Request:**
```json
{
  "client_event_id": "uuid-v4",
  "notification_key_hash": "sha256_hex",
  "text_hash": "sha256_hex",
  "content_fingerprint": "sha256_hex",
  "provider": "yape",
  "amount_cents": 2550,
  "currency": "PEN",
  "sender_name": "Juan Perez",
  "security_code": "482",
  "occurred_at_ms": 1734200123456,
  "is_grouped_summary": false
}
```
- **Response (`200 OK` / `201 Created`):**
```json
{
  "payment_id": "uuid",
  "status": "confirmed" | "duplicate" | "suppressed_expired" | "suppressed_schedule" | "summary_ignored",
  "relayed": true,
  "reason": null
}
```
- **Notas:**
  - `security_code` solo se envía si `show_security_code == true` y `provider == "yape"`. Se almacena **únicamente en Redis (TTL 30 min)** y nunca en Postgres/logs.
  - `SubscriptionWatchdog` evalúa expiración de trials/planes en ventana nocturna (`03:00 America/Lima`) tras el periodo de gracia (`GRACE_HOURS = 48`).

#### `POST /v1/devices/heartbeat` *(JWT)*
`{ "battery_pct", "network_type", "nls_connected", "volume_zero?", "bt_connected?" }` -> `{ "ok": true, "server_time_ms" }`.

#### `PUT /v1/devices/fcm-token` *(JWT)*
`{ "fcm_token": "..." }` -> `{ "ok": true }`.

#### `GET /v1/payments/today?since_ts=0` *(Trabajador `worker_speaker` + JWT)*
Proyección estrictamente limitada para caja (**PROHIBIDO** devolver totales acumulados del día ni métricas de negocio).

#### `GET /v1/payments/summary` *(Dueño `owner_listener|owner_web` + JWT — `403` para `worker_speaker`)*
Devuelve `{ today_cents, yesterday_cents, last_7_days_cents, trial_ends_at, subscription_status, recent_payments }`.

---

## 4. Canal en Tiempo Real (WebSocket + FCM)

### 4.1 WebSocket `GET /v1/realtime?token=<jwt>`
Al conectar (`owner_listener`, `owner_web` o `worker_speaker`), valida JWT y que el dispositivo no esté revocado.
- **`payment.new`:** `{ "id", "provider", "amount_cents", "currency", "sender_name", "security_code", "occurred_at_ms", "is_grouped_summary": false }`
- **`payment.grouped_summary`:** `{ "id", "provider", "occurred_at_ms", "is_grouped_summary": true, "message": "Pagos agrupados en celular del dueño, revisar app" }`
- **`owner.status`:** `{ "status": "online" | "verifying" | "offline" | "listener_down" | "unknown", "nls_connected": boolean }`
- **`subscription.status`:** `{ "status": "trial" | "active" | "past_due" | "suspended", "period_end"?: "...", "message"?: "..." }`
- **`device.revoked`:** `{ "device_id": "...", "reason": "Device revoked by owner" }` -> seguido de cierre WS `4001`.

### 4.2 FCM High-Priority Data Message
Payload `data`-only (`priority: "high"`, `ttl: "60s"`, **sin `notification`** y **sin `collapse_key`**).
- Campos planos en `data` (string): `event_id`, `type`, `provider`, `amount_cents`, `currency`, `sender_name`, `security_code`, `occurred_at_ms`, `emitted_at`, `is_grouped_summary`, `message`.

---

## 5. Endpoints Admin (`/v1/admin/*`)
Aceptan `X-Admin-Key` o `Authorization: Bearer <jwt>` con `adm: true` o `sid: true`.
- `GET /v1/admin/overview` -> `{ summary, tenants }` (con `unknown_count` incluido en `offline_count`).
- `POST /v1/admin/tenants` -> `{ business_name, owner_phone, pin?, doc_number?, status? }` -> `201 Created`.
- `POST /v1/admin/tenants/:id/subscription` -> `{ action: "extend" | "activate" | "suspend" | "reactivate", days?, payment_ref?, plan_code?, notes? }`.
- `GET /v1/admin/regex-rules` -> `{ version, rules, ignore_patterns }`.
- `POST /v1/admin/regex-rules` -> `{ provider, package_name, pattern, groups_map, priority, is_active? }` (`groups_map` soporta `string | number`, validado contra ReDoS con RE2JS).
- `POST /v1/admin/regex-rules/test` -> `{ pattern, groups_map?, provider?, text }`.
- `GET /v1/admin/audit-logs?tenant_id=&action=&limit=&offset=` -> `{ items, total? }`.
