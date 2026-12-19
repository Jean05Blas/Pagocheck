# PagoAlert v2 — Alertas por Voz de Cobros Yape y Plin

Sistema multi-tenant para comercios en Perú que captura notificaciones reales de cobros **Yape y Plin** (BCP, Interbank, BBVA, Scotiabank, BanBif) en el celular del dueño y las anuncia en tiempo real por voz (**TTS + parlante Bluetooth**) en caja, con **Portal Web Unificado**, **Firebase Auth (Correo/Contraseña + Google Sign-In)**, **PostgreSQL 16 + RLS** y **Redis 7**.

---

## Arquitectura del Repositorio

```text
YAPE/
├── Dockerfile               # Build multi-stage unificado (admin-web + backend)
├── docker-compose.yml       # Stack local de desarrollo (Postgres + Redis + Backend)
├── docker-compose.prod.yml  # Stack productivo con Caddy TLS automático (HTTPS/WSS)
├── Caddyfile                # Proxy inverso TLS automático para VPS propio
├── render.yaml              # Blueprint de despliegue en Render
├── firebase.json            # Configuración Firebase Auth (Email/Password + Google, sin Facebook)
├── brand/                   # Logos SVG, DESIGN_TOKENS.md y TERMINOS_CONDICIONES.md
├── backend/                 # API REST + WebSocket + FCM + Watchdog + PostgreSQL/RLS + Redis
│   └── scripts/smoke-remote.mjs # Smoke test QA end-to-end contra servidor local o remoto
├── android/                 # APK único Kotlin + Jetpack Compose + Hilt + Room + RE2/J + FCM (v2.0.0)
├── admin-web/               # Portal Clientes (/) + Ruta oculta SuperAdmin (/admin)
└── docs/
    ├── API_CONTRACT.md      # Contrato compartido Auth/Firebase/HMAC, REST, WS, FCM y Admin
    ├── DEPLOY_REMOTE.md     # Guía paso a paso de despliegue remoto (Render/VPS + Firebase)
    └── PILOT_QA_CHECKLIST.md # Matriz de seguridad, pruebas OEM/audio/red y criterios Go/No-Go
```

---

## Reglas Clave de Seguridad y Privacidad (Ley N° 29733 — Perú)
- **Código de seguridad de Yape (3 dígitos):**
  - Solo se muestra visualmente en pantalla cuando el dueño activa `show_security_code = true`.
  - **NUNCA** se lee en voz alta por TTS (ni en Android ni en Web).
  - **NUNCA** se almacena de forma permanente en PostgreSQL ni en logs (solo efímero en **Redis** `TTL 30 min` y RAM).
- **Aislamiento de roles y controles por trabajador:**
  - **Silenciar:** silencia audio TTS y FCM; el trabajador sigue viendo cobros en pantalla.
  - **Pausar:** pausa temporal sin entrega de nuevas alertas por WS ni FCM.
  - **Revocar:** desconexión y cierre inmediato (`4001` WS, `401` API).
  - SuperAdmin excluido totalmente de Android y de `/` en Web (disponible solo en ruta oculta `/admin`).

---

## Guía de Ejecución y Verificación

### 1. Backend (`backend/`)
```bash
cd backend
npm install
npm run build
npm test          # Vitest (6 archivos / 11 pruebas)
```
Smoke test contra servidor local o remoto:
```bash
node backend/scripts/smoke-remote.mjs https://tu-servidor.com --admin-key=TU_ADMIN_KEY
```

### 2. Web (`admin-web/`)
```bash
cd admin-web
npm install
npm run build
npm run dev       # http://localhost:5173
```

### 3. Android (`android/`)
```bash
cd android
gradle :core:domain:test :core:security:testDebugUnitTest :app:assembleDebug :app:assembleRelease --no-daemon --max-workers=2
```

---

## Documentación Técnica
- [Contrato Compartido de API y WebSocket](docs/API_CONTRACT.md)
- [Guía de Despliegue Remoto](docs/DEPLOY_REMOTE.md)
- [Plan de QA, Seguridad y Criterios Go/No-Go](docs/PILOT_QA_CHECKLIST.md)
