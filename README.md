# YAPE — Sistema de Alertas por Voz de Cobros Yape y Plin (Piloto 15 Locales -> SaaS)

Sistema multi-tenant para comercios en Perú que captura notificaciones reales de cobros **Yape y Plin** (multi-banco: BCP, Interbank, BBVA, Scotiabank, BanBif) en el celular del dueño y las anuncia en tiempo real por voz (**TTS + parlante Bluetooth**) en el celular de caja/trabajador, con **Portal Web Unificado (Dueño + Admin integrado)**, **despliegue remoto privado** y **base de datos real (PostgreSQL 16 + RLS + Redis 7)**.

---

## Arquitectura del Repositorio

```text
YAPE/
├── Dockerfile               # Build multi-stage unificado (admin-web + backend)
├── docker-compose.yml       # Stack local de desarrollo (Postgres + Redis + Backend)
├── docker-compose.prod.yml  # Stack productivo con Caddy TLS automático (HTTPS/WSS)
├── Caddyfile                # Proxy inverso TLS automático para VPS propio
├── render.yaml              # Blueprint de despliegue remoto en Render
├── backend/                 # API REST + WebSocket + FCM + Watchdog + PostgreSQL/RLS + Redis
│   └── scripts/smoke-remote.mjs # Script QA end-to-end contra servidor local o remoto
├── android/                 # APK único Kotlin + Jetpack Compose + Hilt + Room + RE2/J + FCM
├── admin-web/               # Portal Web Unificado (Dueño + Módulo Admin integrado + Vista Caja)
└── docs/
    ├── API_CONTRACT.md      # Contrato compartido Auth/HMAC, endpoints REST, WS, FCM y Admin
    ├── DEPLOY_REMOTE.md     # Guía paso a paso de despliegue remoto (Render/Railway/VPS + SSL)
    └── PILOT_QA_CHECKLIST.md # Matriz de seguridad, pruebas OEM/audio/red y criterios Go/No-Go
```

### Flujo Principal
1. **Modo Dueño (`owner_listener`):** `NotificationListenerService` valida `packageName` + firma SHA-256 del APK bancario, extrae el cobro mediante reglas **RE2/J** actualizables remotamente (sin ReDoS), guarda en cola local **Room** (`OutboxSyncWorker`) y envía a `POST /v1/payments/ingest` firmado con **JWT + HMAC-SHA256 + Nonce anti-replay**. Incluye **URL remota configurable en runtime** y **Modo Admin Operador** desbloqueable con `Admin Key`.
2. **Backend (`backend/`):** Verifica firma HMAC, aplica deduplicación en 3 capas (`client_event_id`, `notification_key_hash`, `content_fingerprint`), persiste el pago en **PostgreSQL** (con Row-Level Security por `tenant_id`), difunde en tiempo real vía **WebSocket + FCM High-Priority (`data`-only)**, ejecuta `SubscriptionWatchdog` (gracia 48h + corte nocturno `03:00 America/Lima`) y sirve `admin-web/dist` en el mismo origen (`SERVE_WEB=true`).
3. **Modo Trabajador (`worker_speaker`):** Se vincula con QR/código efímero de un solo uso (TTL 5 min), deduplica eventos entre WS y FCM por `event_id`, reproduce un tono pre-roll anti-standby Bluetooth y locuta el cobro vía **TextToSpeech** nativo (con regla de pagos atrasados `> 120s` y fallback a altavoz si se desconecta BT).
4. **Portal Web Unificado (`admin-web/`):** Acceso Dueño (celular + PIN), módulo Admin integrado dentro del Dueño (para `is_superadmin` o vía `POST /v1/auth/admin/unlock`) y vista opcional de Caja Web.

---

## Reglas Clave de Seguridad y Privacidad (Ley N° 29733 — Perú)
- **Código de seguridad de Yape (3 dígitos):**
  - Solo se muestra visualmente en pantalla cuando el dueño tiene activo `show_security_code = true`.
  - **NUNCA** se lee en voz alta por TTS (ni en Android ni en Web).
  - **NUNCA** se almacena de forma permanente en PostgreSQL ni en logs (solo efímero en **Redis** con `TTL <= 30 min`).
- **Minimización y Control Privado:** No se guarda `raw_notification_text` en Postgres ni en logs; `OWNER_INVITE_CODE` permite restringir registros en entornos privados; rate-limit 5 intentos / 5 min en PIN, `web-login`, `admin/unlock` y pairing.
- **Separación de roles:** El trabajador nunca recibe totales acumulados del día ni métricas de negocio; su sesión puede revocarse instantáneamente (`DELETE /v1/devices/:id`, cierre WS `4001`).

---

## Guía de Ejecución y Verificación

### 1. Backend (`backend/`)
```bash
cd backend
npm install
npm run build
npm test          # Vitest (5 archivos / 8 pruebas)
```
Despliegue remoto con Postgres + Redis reales: ver [docs/DEPLOY_REMOTE.md](docs/DEPLOY_REMOTE.md).
Verificación end-to-end contra servidor remoto:
```bash
node backend/scripts/smoke-remote.mjs https://tu-servidor.com --admin-key=TU_KEY --invite-code=TU_INVITE
```

### 2. Portal Web Unificado (`admin-web/`)
```bash
cd admin-web
npm install
npm run build
npm run dev       # http://localhost:5173 (proxy a http://localhost:3000)
```

### 3. App Android (`android/`)
Ver detalle completo en [android/README.md](android/README.md):
```bash
cd android
gradle :core:domain:test :core:security:testDebugUnitTest assembleDebug assembleRelease --no-daemon --max-workers=2
```

---

## Documentación Técnica
- [Contrato Compartido de API y WebSocket](docs/API_CONTRACT.md)
- [Guía de Despliegue Remoto Privado](docs/DEPLOY_REMOTE.md)
- [Plan de QA, Seguridad y Criterios Go/No-Go](docs/PILOT_QA_CHECKLIST.md)
