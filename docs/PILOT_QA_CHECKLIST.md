# Plan de QA, Seguridad y Criterios Go/No-Go — PagoAlert v2

Este checklist rige la validación técnica, funcional, de UX y de seguridad para **PagoAlert v2** antes de desplegar a producción/piloto en los 15 comercios.

---

## 1. Controles de Seguridad Obligatorios a Verificar

- [ ] **Whitelist de paquetes y firma de apps de pago:** `PaymentNotificationListenerService` rechaza cualquier notificación fuera de la allowlist (`Yape`, `BCP`, `Interbank`, `BBVA`, `Scotiabank`, `BanBif`) o con firma SHA-256 distinta.
- [ ] **Anti-spoofing local y HMAC + Anti-Replay:**
  - Notificación falsa local -> **0%** detección.
  - `POST /v1/payments/ingest` exige **estrictamente** `owner_listener` + HMAC + `X-Nonce` único (`401` en replay, `401` fuera de `±90s`, `403` para `owner_web`/`worker_speaker`).
- [ ] **Firebase Auth (Email/Password + Google Sign-In, SIN Facebook):**
  - Verificación de `id_token` contra proyecto `pagocheckv1` (y `email_verified` obligatorio al vincular por correo o autorizar `ADMIN_EMAILS`).
  - Sin código de invitación obligatorio cuando `OWNER_INVITE_CODE` está vacío; Términos y Condiciones obligatorios en registro (incluyendo Google Sign-In desde tab `Ingresar` para cuentas nuevas).
  - Re-login en Android (`POST /v1/auth/owner/firebase-login`) reconecta/reemplaza `owner_listener` limpiamente (**0** errores `409`).
- [ ] **Aislamiento estricto de SuperAdmin y opciones técnicas:**
  - **Android:** Cero UI/código de SuperAdmin (`OwnerAdminTab` eliminado); `usesCleartextTraffic="true"` solo en `src/debug/AndroidManifest.xml`; `ServerConfigDialog` oculto tras **7 toques** en `PagoAlert v2.0.0`.
  - **Web `/`:** Solo `Soy Dueño` y `Vista Caja` (cero `Operador Admin`, `ADMIN_API_KEY`, `Demo Local` o URL técnica).
  - **Web `/admin`:** Ruta oculta protegida (`ADMIN_API_KEY` o `ADMIN_EMAILS` verificados); propietarios normales reciben `403`.
- [ ] **Separación real de controles por trabajador (Mute vs Pause vs Revoke):**
  - **Silenciar:** Trabajador recibe WS `payment.new` (`muted: true`) y lo muestra con banner *"Silenciado por el dueño (solo visual)"*, **sin TTS ni FCM**.
  - **Pausar:** Trabajador **no** recibe `payment.new` por WS ni FCM, y `GET /v1/payments/today` devuelve `items: []` + `device_state.is_paused = true`.
  - **Revocar:** WS cerrado (`4001`), API devuelve `401` y limpia sesión local.
- [ ] **Seguridad del Código de Seguridad Yape (3 dígitos) y Ley N° 29733:**
  - Solo visual cuando `show_security_code = true`; **NUNCA** locutado por TTS (Android ni Web); **NUNCA** persistido en PostgreSQL ni en logs (solo efímero en Redis TTL 30 min y RAM).
  - Redacción de `?token=[REDACTED]` en logs de acceso Fastify (`/v1/realtime`).
  - `allowBackup="false"` en Android; `smoke-remote.mjs` y `git status` libres de secretos.

---

## 2. Matriz de Pruebas Funcionales y de Campo (OEMs + Audio + Red)

- [ ] **Marca unificada `PagoAlert`:** Logo SVG/vectorial presente en Web y launcher Android; cero residuos de `YapeAlert`, `Yape & Plin Voz` o `PagoCheck` en UI visible.
- [ ] **OEMs reales (Android 10–15, gama baja/media 2–4 GB RAM):** Xiaomi/Redmi (Autostart + Sin restricciones + Candado), Samsung (Nunca suspendida), Motorola (Sin optimización batería).
- [ ] **Yape + Plin Multi-banco + Agrupados:** Montos con `tnum`, regla negativa (*"Yapeaste"*), `FLAG_GROUP_SUMMARY` / `InboxStyle`, `content_fingerprint` distinto cuando cambia `security_code` dentro del mismo minuto.
- [ ] **Audio y Pantalla apagada (8h noche):** Pre-roll chime BT anti-standby, fallback altavoz al apagar BT, alerta Vol=0/DND, botón local `Silenciar / Activar`, `Probar sonido`, `Repetir último`, y regla `> 120s` (*"Pago atrasado"*).
- [ ] **Portal Web Dueño y Horarios:** `GET/PATCH /v1/tenant/settings` con `explicitNulls` al cancelar pausa 1h y limpiar `muted_until`/`paused_until`, editor de días/horario comercial (`HH:mm`), QR countdown real + botón `Regenerar código`.

---

## 3. Criterios de Salida ("Go / No-Go")

| # | Criterio | Meta Obligatoria (Go) | Bloqueante |
| :-: | :--- | :--- | :-: |
| 1 | **Seguridad, Roles y Privacidad** | 0 fugas de `security_code`, `?token=` o secretos; 0 SuperAdmin/Facebook en clientes; 100% rechazo HMAC inválido/replay/RBAC | Sí |
| 2 | **Builds y Tests Automatizados** | `backend` (`tsc` + Vitest 100%), `admin-web` (`tsc -b && vite build`), `android` (JUnit 100% + `assembleDebug` + `assembleRelease`) en verde | Sí |
| 3 | **Smoke Test Remoto** | `node backend/scripts/smoke-remote.mjs <URL_REMOTA>` pasando al 100% contra BD real (Postgres + Redis) | Sí |
| 4 | **Mute vs Pause vs Revoke + Re-login** | 100% verificado end-to-end (sin `409` al re-iniciar sesión en Android/Web) | Sí |
| 5 | **Confiabilidad OEM y Latencia** | >= 98% entregas en 24–48h (Xiaomi/Samsung/Motorola) y latencia p95 `<= 4s` | Sí |
