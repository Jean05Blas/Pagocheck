# Guía de Despliegue Remoto Privado (PostgreSQL + Redis + HTTPS/WSS)

Esta guía describe cómo desplegar el sistema **YapeVoz** en un entorno remoto privado para pruebas reales en campo (Render, Railway o VPS Docker con Caddy/HTTPS), manteniendo la base de datos real (**PostgreSQL 16 + RLS** y **Redis 7**), el portal unificado **Dueño + Admin** servido en el mismo origen (`SERVE_WEB=true`), y acceso restringido mediante `OWNER_INVITE_CODE`.

---

## 1. Secretos y Variables de Entorno Obligatorias

Antes de desplegar, genera secretos criptográficos únicos (nunca uses los valores `dev-*` de ejemplo):

```bash
# Generar JWT_SECRET (64 hex) y MASTER_ENCRYPTION_KEY (64 hex = 32 bytes AES-256-GCM)
openssl rand -hex 32
openssl rand -hex 32

# Generar ADMIN_API_KEY de alta entropía
openssl rand -base64 32
```

| Variable | Obligatoria | Descripción |
| :--- | :-: | :--- |
| `NODE_ENV` | Sí | `production` |
| `PORT` | Sí | `3000` (o el asignado por Render/Railway) |
| `STORAGE_DRIVER` | Sí | `postgres` |
| `DATABASE_URL` | Sí | Cadena `postgres://...` de tu instancia PostgreSQL 16 |
| `PG_SSL` | Remoto | `true` si la BD gestionada exige TLS (`sslmode=require`) |
| `REDIS_URL` | Sí | `redis://...` o `rediss://...` (TLS en Redis gestionado) |
| `AUTO_MIGRATE` | Recomendado | `true` — ejecuta migraciones idempotentes (`001`..`003`) al arrancar con `pg_advisory_lock` |
| `SERVE_WEB` | Recomendado | `true` — sirve `admin-web/dist` desde el mismo dominio HTTPS/WSS del backend |
| `JWT_SECRET` | Sí | Mínimo 32 caracteres aleatorios |
| `MASTER_ENCRYPTION_KEY` | Sí | Hex de 64 caracteres (cifrado `device_secret` AES-256-GCM) |
| `ADMIN_API_KEY` | Sí | Clave maestra para `/v1/admin/*` y `POST /v1/auth/admin/unlock` |
| `OWNER_INVITE_CODE` | Privado | Código secreto para restringir `POST /v1/auth/owner/register` solo a comercios autorizados |
| `ADMIN_OWNER_PHONES` | Opcional | Lista separada por comas (ej. `+51999888777`) promovidos a `is_superadmin` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Opcional (FCM) | JSON completo de la cuenta de servicio Firebase para push en pantalla apagada |
| `CORS_ORIGINS` | Opcional | Orígenes permitidos si sirves `admin-web` en otro dominio |

---

## 2. Opción A — Despliegue Rápido en Render / Railway

### Render (`render.yaml` en la raíz del repo)
1. Sube el repositorio a tu cuenta privada de GitHub/GitLab.
2. En Render, crea un **Blueprint** apuntando al repositorio (detectará `render.yaml` y el `Dockerfile` raíz que compila `admin-web/` + `backend/`).
3. Configura las variables marcadas `sync: false`:
   - `OWNER_INVITE_CODE` (ej. un código privado para tu equipo).
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (para FCM High-Priority en producción).
   - `ADMIN_OWNER_PHONES` (opcional, teléfonos superadmin).
4. Verifica el health check en `https://<tu-servicio>.onrender.com/health/ready` -> debe devolver `200` con PostgreSQL y Redis en verde.

### Railway
1. Crea un proyecto con 3 servicios: **PostgreSQL**, **Redis** y tu **Repo (Dockerfile raíz)**.
2. Conecta `DATABASE_URL=${{Postgres.DATABASE_URL}}` y `REDIS_URL=${{Redis.REDIS_URL}}`.
3. Añade `NODE_ENV=production`, `STORAGE_DRIVER=postgres`, `AUTO_MIGRATE=true`, `SERVE_WEB=true`, `PG_SSL=true` (si aplica) y tus secretos (`JWT_SECRET`, `MASTER_ENCRYPTION_KEY`, `ADMIN_API_KEY`, `OWNER_INVITE_CODE`).
4. Genera un dominio público HTTPS en Railway -> obtendrás una sola URL `https://...up.railway.app` para Portal Web, API REST y WebSocket (`wss://`).

---

## 3. Opción B — VPS Propio con Docker + Caddy (TLS Automático Let's Encrypt)

1. Apunta un subdominio (ej. `yapevoz.tudominio.com`) a la IP pública de tu VPS (`A record`).
2. En el VPS, configura `.env.prod` con todos los secretos anteriores (incluyendo `DOMAIN=yapevoz.tudominio.com`, `OWNER_INVITE_CODE`, `JWT_SECRET`, `MASTER_ENCRYPTION_KEY`, `ADMIN_API_KEY`).
3. Levanta el stack productivo con `docker-compose.prod.yml` y `Caddyfile`:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
   ```
4. Caddy aprovisionará automáticamente el certificado HTTPS/WSS y hará proxy inverso al backend (puerto `3000`).

---

## 4. Verificación Remota End-to-End (Smoke Test)

Ejecuta el script automatizado contra tu URL remota real antes de instalar el APK en celulares de prueba:

```bash
node backend/scripts/smoke-remote.mjs https://tu-servidor-remoto.com \
  --admin-key="TU_ADMIN_API_KEY" \
  --invite-code="TU_OWNER_INVITE_CODE"
```

El script verifica:
1. `/health/ready` (PostgreSQL + Redis reales conectados).
2. Bloqueo de registro sin `invite_code` (`403`) y registro válido de dueño (`201`).
3. `POST /v1/auth/owner/web-login` y `POST /v1/auth/admin/unlock` + acceso `/v1/admin/overview`.
4. Pairing de trabajador, conexión WebSocket en vivo, ingesta HMAC de Yape (con código de seguridad solo visual) + Plin, deduplicación, rechazo de replay HMAC (`401`) y revocación instantánea (`4001`).

---

## 5. Conexión desde Portal Web y App Android

- **Portal Web Unificado:** Abre `https://tu-servidor-remoto.com/` en navegador.
  - Inicia sesión con **Celular + PIN** en *Acceso Dueño* para ver resumen, cobros en vivo, dispositivos y configuración.
  - Toca **Modo Admin / Operador** (o inicia con `Admin Key` si eres operador) para abrir Monitor Global, Suscripciones, Editor Regex y Auditoría.
- **App Android (APK único):**
  - En la pantalla inicial o ajustes, ingresa `https://tu-servidor-remoto.com` y pulsa **Probar conexión** (`/health`).
  - Al registrar un nuevo dueño, ingresa el `OWNER_INVITE_CODE` configurado en el servidor.
