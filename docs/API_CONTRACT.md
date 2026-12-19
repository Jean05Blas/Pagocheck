# Contrato Compartido de API — PagoAlert v2

Este documento define el contrato único de integración entre **`backend/` (Fastify + PostgreSQL + Redis + FCM)**, **`android/` (APK único PagoAlert Dueño/Trabajador)** y **`admin-web/` (Portal Clientes `/` + Ruta oculta SuperAdmin `/admin`)**.

---

## 1. Reglas de Seguridad y Privacidad Transversales

1. **Regla estricta de Código de Seguridad Yape (3 dígitos):**
   - Solo se extrae y envía si el dueño activó `show_security_code = true`.
   - **Nunca se lee en voz alta por TTS** en el dispositivo trabajador (Android ni Web).
   - **Nunca se persiste de forma permanente en PostgreSQL ni en logs**; en el backend solo vive de forma efímera en Redis (`TTL <= 30 min`, `1800s`).
2. **Privacidad y Minimización (Ley N° 29733 — Perú):**
   - Nunca almacenar `raw_notification_text` en Postgres ni en logs.
   - Tráfico productivo 100% **HTTPS / WSS (TLS 1.2+ / 1.3)** (`usesCleartextTraffic` solo en `android/app/src/debug/AndroidManifest.xml`, ausente en `main`).
   - Redacción automática de `?token=[REDACTED]` en logs de acceso Fastify (`/v1/realtime`).
   - Aislamiento multi-tenant estricto: `tenant_id`, `branch_id` y `register_id` provienen **únicamente del JWT verificado**.
3. **Separación de SuperAdmin y Soporte Técnico:**
   - **Android:** **Cero** código/UI de SuperAdmin (`OwnerAdminTab` eliminado); diálogo de URL de servidor oculto tras **7 toques** en la versión (`PagoAlert v2.0.0`).
   - **Web `/`:** Solo `Soy Dueño` y `Vista Caja`.
   - **Web `/admin`:** Ruta oculta independiente para SuperAdmin (`ADMIN_API_KEY` o Firebase en `ADMIN_EMAILS`).

---

## 2. Autenticación, Roles, Firebase Auth y HMAC

### 2.1 Roles JWT (`Authorization: Bearer <jwt>`)
- `owner_listener`: Dispositivo Android dueño que escucha notificaciones y firma rutas sensibles con **HMAC-SHA256**.
- `owner_web`: Sesión web de dueño (`web_sessions`), sin `device_secret` de Keystore; **prohibido** llamar `POST /v1/payments/ingest`.
- `worker_speaker`: Dispositivo trabajador (Android o Caja Web), sin acceso a totales (`/v1/payments/summary` -> `403`).
- `admin_web`: Token SuperAdmin emitido por `POST /v1/auth/admin/firebase-login` (`adm: true, sid: true`), autorizado solo en `/v1/admin/*` y rechazado en rutas de negocio/WS.

### 2.2 Firma HMAC-SHA256 (Obligatoria para `owner_listener` en rutas sensibles)
Rutas protegidas: `POST /v1/payments/ingest`, `POST /v1/pairing-codes`, `PATCH /v1/devices/:id`, `DELETE /v1/devices/:id`, `PATCH /v1/tenant/settings`.
- Headers: `X-Device-Id`, `X-Timestamp` (`±90s`), `X-Nonce` (UUID en Redis `TTL 180s`), `X-Signature = HMAC_SHA256_HEX(device_secret, METHOD|PATH|TIMESTAMP|NONCE|SHA256_HEX(RAW_BODY))`.

### 2.3 Normalización de Celular y Rate-Limiting
- `normalizePeruPhone()` normaliza `+51 9XX XXX XXX` / `519XXXXXXXX` / `9XXXXXXXX` a 9 dígitos (`9XXXXXXXX`) en todos los registros, logins y creación de tenants.
- Rate-limiting (`429`, `Retry-After: 300`): máx. 5 intentos fallidos / 5 min en `verifyOwnerPin`, `web-login`, `admin/unlock`, `admin/firebase-login` y `worker/pair`.

---

## 3. Endpoints Principales (`/health*`, `/v1/*`)

### 3.0 Configuración Pública y Salud
- `GET /health` -> `{ status: "ok", brand: "PagoAlert", storage, timestamp }`
- `GET /health/ready` -> Verifica `SELECT 1` Postgres + `PING` Redis (`200` o `503`).
- `GET /v1/public-config` -> `{ brand: "PagoAlert", invite_code_required: boolean, firebase: { apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId } | null, terms_version: "2026-12-v1" }`

### 3.1 Auth Firebase (Email/Password y Google Sign-In — SIN Facebook) y Legacy
- `POST /v1/auth/owner/firebase-login`: `{ id_token, client_type: "android"|"web", device_name?, android_id_hash?, replace_listener? }`
  - Si aún no tiene negocio: `200 { needs_onboarding: true, email, display_name, provider }`.
  - Si existe: emite sesión (`owner_listener` reconectado/reemplazado con `device_secret` fresco sin devolver `409`, o `owner_web`) + `settings` + `is_superadmin`.
- `POST /v1/auth/owner/firebase-register`: `{ id_token, business_name, owner_phone, pin, invite_code?, client_type, device_name?, android_id_hash? }` (registro abierto por defecto; `invite_code` solo se valida si `OWNER_INVITE_CODE` está configurado en el servidor).
- `POST /v1/auth/admin/firebase-login`: `{ id_token }` -> verifica `ADMIN_EMAILS` / `is_superadmin`, emite `admin_token` (`role: "admin_web"`).
- `POST /v1/auth/owner/register` y `POST /v1/auth/owner/web-login`: retrocompatibles con teléfono peruano normalizado.
- `POST /v1/auth/admin/unlock`: `{ admin_key? }` (para sesiones web/dueño autorizadas por key o `ADMIN_EMAILS`).
- `POST /v1/auth/refresh`: `{ refresh_token }` -> rota token preservando `uid`, `email` y `sid`.

### 3.2 Dispositivos, Trabajadores y Controles (Silenciar vs Pausar vs Revocar)
- `POST /v1/pairing-codes` *(Dueño + PIN; + HMAC si `owner_listener`)* -> `{ code, qr_payload, expires_at }` (6 chars, 5 min, 1 uso).
- `POST /v1/auth/worker/pair` -> `{ code, device_name, android_id_hash }` -> `201`.
- `GET /v1/devices` *(Dueño)* -> Lista dispositivos con `alias`, `is_muted`, `muted_until`, `is_paused`, `paused_until` y `heartbeat: { status, battery_pct, network_type, nls_connected, volume_zero, bt_connected, last_heartbeat_at }`.
- `PATCH /v1/devices/:id` *(Dueño + `X-Owner-Pin`; + HMAC si `owner_listener`)* -> Edita `alias`, `is_muted`, `muted_until`, `is_paused`, `paused_until` (solo para `worker_speaker`, `400` en `owner_listener`). Emite WS `device.settings` inmediato al dispositivo.
- `DELETE /v1/devices/:id` *(Dueño + `X-Owner-Pin`; + HMAC si `owner_listener`)* -> Revoca (`4001` WS, `401` API).

### 3.3 Pagos, Settings y Regex
- `GET /v1/tenant/settings` y `PATCH /v1/tenant/settings` *(Dueño)*
- `GET /v1/regex-rules?since_version=0` *(Autenticado)*
- `POST /v1/payments/ingest` *(SOLO `owner_listener` + HMAC)*:
  - Entrega por canal individual `device:{id}` + `web:{tid}:reg:{rid}` (Portal Dueño Web):
    - **Trabajador pausado:** NO recibe WS `payment.new` ni FCM.
    - **Trabajador silenciado:** SÍ recibe WS `payment.new` con `muted: true` (solo visual, sin TTS) y NO recibe FCM.
    - **Trabajador normal:** recibe WS `payment.new` (`muted: false`) + FCM High-Priority (`ttl=60s`, sin `collapse_key`).
- `GET /v1/payments/today?since_ts=0` *(Trabajador)* -> `{ items, device_state: { alias, is_muted, muted_until, is_paused, paused_until } }` (`items: []` si está pausado; sin totales).
- `GET /v1/payments/summary` *(Dueño)* -> `{ today_cents, yesterday_cents, last_7_days_cents, trial_ends_at, subscription_status, settings, recent_payments }`.

---

## 4. WebSocket `/v1/realtime?token=<jwt>` y Admin `/v1/admin/*`
- Eventos WS: `payment.new` (incluye `muted: boolean`), `payment.grouped_summary`, `owner.status`, `subscription.status`, `device.settings`, `device.revoked` (cierre `4001`).
- Endpoints Admin (`/v1/admin/*` con `X-Admin-Key` o Bearer `adm: true`/`sid: true`): `GET /overview`, `POST /tenants`, `POST /tenants/:id/subscription`, `GET/POST /regex-rules`, `POST /regex-rules/test`, `GET /audit-logs`.
