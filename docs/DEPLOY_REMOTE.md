# Guía de Despliegue Remoto — PagoAlert v2 (PostgreSQL + Redis + Firebase Auth)

Guía para desplegar **PagoAlert v2** en Render, Railway o VPS Docker con **PostgreSQL 16 + RLS**, **Redis 7**, **Firebase Auth (`pagocheckv1`: Email/Password + Google Sign-In)** y **registro libre abierto por defecto**.

---

## 1. Secretos y Variables de Entorno

Genera secretos criptográficos únicos en producción:
```bash
openssl rand -hex 32   # JWT_SECRET (y otro distinto para MASTER_ENCRYPTION_KEY)
openssl rand -base64 32 # ADMIN_API_KEY
```

| Variable | Obligatoria | Descripción |
| :--- | :-: | :--- |
| `NODE_ENV` | Sí | `production` |
| `PORT` | Sí | `3000` (o puerto asignado por la plataforma) |
| `STORAGE_DRIVER` | Sí | `postgres` |
| `DATABASE_URL` | Sí | Cadena `postgres://...` de PostgreSQL 16 |
| `PG_SSL` | Remoto | `true` si la BD exige TLS (`sslmode=require`) |
| `REDIS_URL` | Sí | `redis://...` o `rediss://...` |
| `AUTO_MIGRATE` | Recomendado | `true` — ejecuta migraciones `001`..`004` al arrancar con `pg_advisory_lock` |
| `SERVE_WEB` | Recomendado | `true` — sirve `admin-web/dist` (incluyendo `/` y `/admin`) desde el mismo origen HTTPS/WSS |
| `JWT_SECRET` | Sí | Mínimo 32 caracteres aleatorios |
| `MASTER_ENCRYPTION_KEY` | Sí | Hex 64 chars (AES-256-GCM para `device_secret`) |
| `ADMIN_API_KEY` | Sí | Clave maestra de acceso a `/admin` y `/v1/admin/*` |
| `OWNER_INVITE_CODE` | Opcional | **Vacío por defecto** (registro libre abierto). Si tiene valor, exige `invite_code` al registrarse |
| `ADMIN_EMAILS` | Recomendado | Correos separados por coma autorizados como SuperAdmin en `/admin` (Email/Google) |
| `ADMIN_OWNER_PHONES` | Opcional | Teléfonos (9 dígitos) promovidos a `is_superadmin` |
| `FIREBASE_PROJECT_ID` | Recomendado | `pagocheckv1` (valor por defecto) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Recomendado | JSON de cuenta de servicio Firebase (habilita FCM push y verificación de tokens revocados) |

---

## 2. Despliegue en Render (`render.yaml`)

1. Conecta el repositorio a Render (Blueprint `render.yaml` + `Dockerfile` raíz que compila `admin-web` y `backend`).
2. Configura las variables `sync: false`: `DATABASE_URL`, `REDIS_URL`, `ADMIN_EMAILS` (tu correo de operador), y `FIREBASE_SERVICE_ACCOUNT_JSON`.
3. **Importante si actualizas un servicio existente:** en el Dashboard de Render, **borra o deja vacía** `OWNER_INVITE_CODE` para mantener el registro libre abierto.
4. Verifica `GET https://<tu-dominio>/health/ready` (`200`, `brand: "PagoAlert"`, Postgres + Redis OK).

## 3. Configuración Firebase (`pagocheckv1`)

1. Autenticación habilitada en `firebase.json`: **Email/Password** y **Google Sign-In** (sin Facebook).
2. En **Firebase Console > Authentication > Settings > Authorized domains**, confirma que estén `localhost` y tu dominio productivo (ej. `yapevoz-api-7cic.onrender.com`).
3. Para compilar Android con Google Sign-In en un nuevo entorno, descarga `android/app/google-services.json` (archivo gitignored) con los SHA-1 registrados:
   ```bash
   npx -y firebase-tools@latest apps:sdkconfig ANDROID 1:1058887186520:android:28e0ccf15082fafe92b22d --project pagocheckv1 -o android/app/google-services.json
   ```

## 4. Opción VPS con Docker + Caddy (TLS automático)

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```
`Caddyfile` aprovisiona certificado Let's Encrypt automático y hace proxy inverso hacia el backend (`:3000`).

## 5. Smoke Test Post-Deploy

```bash
node backend/scripts/smoke-remote.mjs https://tu-servidor-remoto.com \
  --admin-key="TU_ADMIN_API_KEY"
```
*(Agrega `--invite-code="..."` solo si activaste `OWNER_INVITE_CODE` en ese servidor).*
