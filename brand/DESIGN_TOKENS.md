# PagoAlert — Sistema de Diseño y Tokens (v2.0)

Guía única de identidad visual, tokens CSS/Compose, ícono adaptativo Android (`108×108`), accesibilidad y glosario de textos amigables en español peruano para **PagoAlert** (Web y Android).

---

## 1. Activos de marca (`brand/`)

| Archivo | Uso recomendado | Fondo recomendado |
|---|---|---|
| `brand/pagoalert-mark.svg` | Isotipo cuadrado `512×512` (app, splash, tarjetas de acceso, open-graph) | Claro (`#FFFFFF` / `#F8FAFC`) y oscuro (`#0F172A`) |
| `brand/pagoalert-logo.svg` | Lockup horizontal `376×96` (header Web, pantalla de ingreso/registro) | Claro (`#FFFFFF` / `#F8FAFC`) |
| `brand/favicon.svg` | Favicon simplificado `64×64` (legible a `16px` y `32px`) | Cualquiera (contenedor squircle integrado) |

> **Uso sobre fondo oscuro en Web:** usa `pagoalert-mark.svg` + texto HTML **`Pago`** en `#FFFFFF` y **`Alert`** en `#A78BFA` (`font-weight: 800`, `letter-spacing: -0.03em`).
>
> **Regla de marca:** usar siempre **`PagoAlert`** en pantallas de cliente, título del navegador, notificaciones y logs visibles. No usar nombres heredados.

---

## 2. Paleta de colores compartida

### 2.1 Tokens principales

| Token | CSS Variable | Hex | Kotlin Compose | Uso |
|---|---|---|---|---|
| Indigo 600 (Primario) | `--pa-primary` | `#4F46E5` | `Color(0xFF4F46E5)` | CTA principales, enlaces, inicio degradado hero |
| Violet 600 (Acento) | `--pa-primary-end` | `#7C3AED` | `Color(0xFF7C3AED)` | Fin degradado marca, acentos destacados |
| Emerald 500 (Éxito) | `--pa-success` | `#10B981` | `Color(0xFF10B981)` | Confirmación de cobro, estado **Activo**, en vivo |
| Emerald 50 | `--pa-success-bg` | `#ECFDF5` | `Color(0xFFECFDF5)` | Fondo de pills/banners positivos |
| Amber 500 (Advertencia) | `--pa-warning` | `#F59E0B` | `Color(0xFFF59E0B)` | **Silenciado (solo audio)**, plan en gracia, volumen bajo |
| Amber 50 | `--pa-warning-bg` | `#FFFBEB` | `Color(0xFFFFFBEB)` | Fondo de banners de advertencia/silencio |
| Red 500 (Error / Revocado) | `--pa-danger` | `#EF4444` | `Color(0xFFEF4444)` | **Revocado**, errores de validación/red, acciones destructivas |
| Red 50 | `--pa-danger-bg` | `#FEF2F2` | `Color(0xFFFEF2F2)` | Fondo de alertas críticas y error |
| Slate 50 (Fondo app) | `--pa-bg` | `#F8FAFC` | `Color(0xFFF8FAFC)` | Lienzo general de la aplicación |
| Blanco (Superficie) | `--pa-surface` | `#FFFFFF` | `Color(0xFFFFFFFF)` | Tarjetas, modales, barra superior, inputs |
| Slate 200 (Borde) | `--pa-border` | `#E2E8F0` | `Color(0xFFE2E8F0)` | Bordes de tarjetas, divisores, contorno inputs |
| Slate 900 (Texto principal) | `--pa-text` | `#0F172A` | `Color(0xFF0F172A)` | Títulos, montos `S/` mostrador, copy principal |
| Slate 600 (Texto secundario) | `--pa-text-muted` | `#475569` | `Color(0xFF475569)` | Descripciones, subtítulos, metadatos |
| Slate 400 (Texto terciario) | `--pa-text-subtle` | `#94A3B8` | `Color(0xFF94A3B8)` | Placeholders, horas secundarias, estados inactivos |

### 2.2 Estados del trabajador / caja (diferenciación obligatoria)

Nunca depender **solo del color**: acompañar siempre con **ícono + etiqueta clara**.

| Estado | Familia | Punto / Acento | Fondo pill/banner | Borde | Texto (AA >= 4.5:1) | Qué significa para el negocio |
|---|---|---|---|---|---|---|
| **Activo** | Emerald | `#10B981` | `#ECFDF5` | `#A7F3D0` | `#065F46` | Recibe alertas en pantalla, voz y notificaciones push. |
| **Silenciado (solo audio)** | Amber | `#F59E0B` | `#FFFBEB` | `#FDE68A` | `#92400E` | **Sí ve** los pagos en pantalla (`"Silenciado por el dueño"`), sin voz ni push. |
| **Pausado (sin alertas)** | Slate / Rose | `#E11D48` (acento pausa) / `#64748B` (chip neutro) | `#FFF1F2` (banner pausa) / `#F1F5F9` (chip) | `#FECDD3` / `#CBD5E1` | `#9F1239` (banner) / `#334155` (chip) | **No recibe ninguna alerta** temporalmente (`"Pausado por el dueño"`). |
| **Revocado** | Red | `#EF4444` | `#FEF2F2` | `#FECACA` | `#991B1B` | Acceso eliminado permanentemente; desconectado del negocio. |

> **Por qué Slate/Rose en Pausado:** así se distingue al instante de **Silenciado** (Amber, sigue viendo pagos) y de **Revocado** (Red intenso, eliminación definitiva).

### 2.3 Gradientes y variables CSS listas para copiar

```css
:root {
  --pa-primary: #4F46E5;
  --pa-primary-end: #7C3AED;
  --pa-gradient: linear-gradient(135deg, #4F46E5 0%, #7C3AED 100%);
  --pa-gradient-hover: linear-gradient(135deg, #4338CA 0%, #6D28D9 100%);

  --pa-success: #10B981;
  --pa-success-bg: #ECFDF5;
  --pa-success-border: #A7F3D0;
  --pa-success-text: #065F46;

  --pa-warning: #F59E0B;
  --pa-warning-bg: #FFFBEB;
  --pa-warning-border: #FDE68A;
  --pa-warning-text: #92400E;

  --pa-paused: #E11D48;
  --pa-paused-bg: #FFF1F2;
  --pa-paused-border: #FECDD3;
  --pa-paused-text: #9F1239;
  --pa-paused-slate: #64748B;
  --pa-paused-slate-bg: #F1F5F9;

  --pa-danger: #EF4444;
  --pa-danger-bg: #FEF2F2;
  --pa-danger-border: #FECACA;
  --pa-danger-text: #991B1B;

  --pa-bg: #F8FAFC;
  --pa-surface: #FFFFFF;
  --pa-border: #E2E8F0;
  --pa-text: #0F172A;
  --pa-text-muted: #475569;
  --pa-text-subtle: #94A3B8;

  --pa-radius-card: 16px;
  --pa-radius-control: 12px;
  --pa-radius-pill: 999px;
  --pa-radius-modal: 20px;

  --pa-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05);
  --pa-shadow-md: 0 6px 20px -4px rgba(15, 23, 42, 0.08), 0 2px 6px -1px rgba(15, 23, 42, 0.04);
  --pa-shadow-lg: 0 20px 40px -12px rgba(15, 23, 42, 0.14);
  --pa-shadow-brand: 0 10px 24px -6px rgba(79, 70, 229, 0.35);

  --pa-font-sans: 'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
}
```

### 2.4 Badges de billeteras (referencia sugerida)

- **Yape:** acento morado suave `#7C3AED` sobre `#F5F3FF` (o `#6D28D9` texto).
- **Plin:** acento cian/emerald suave `#0D9488` sobre `#F0FDFA` (o `#0F766E` texto).
- **Bancos / Otros:** acento Slate/Indigo `#4F46E5` sobre `#EEF2FF`.

---

## 3. Radios, espaciado y sombras

| Elemento | Web (`px`) | Android (`dp`) | Notas |
|---|---|---|---|
| Tarjetas principales / Hero | `16px` | `16.dp` | Borde `1px solid #E2E8F0` en tarjetas blancas |
| Botones e inputs | `12px` | `12.dp` | Altura mínima interactiva `48px` / `48.dp` |
| Pills, chips de estado, badges | `999px` | `CircleShape` / `999.dp` | Padding horizontal generoso (`10px–14px`) |
| Modales / bottom sheets | `20px` | `24.dp` (top corners) | Backdrop `rgba(15, 23, 42, 0.45)` |
| Escala base de espaciado | `4 / 8 / 12 / 16 / 24 / 32px` | `4 / 8 / 12 / 16 / 24 / 32.dp` | Margen lateral móvil `16px` / `16.dp` |

**Elevaciones Android sugeridas:**
- Tarjetas en reposo: `0.dp` con borde `1.dp` `#E2E8F0` (o `1.dp` sombra sutil).
- Hero card con degradado `#4F46E5 → #7C3AED`: `4.dp`–`6.dp` con `ambientColor`/`spotColor` `#4F46E5`.
- Botón primario / FAB: `2.dp`–`4.dp`.
- Bottom sheet / modal: `12.dp`.

---

## 4. Tipografía y números tabulares

- **Familia principal:** `Inter` o `Plus Jakarta Sans` (sin bloquear render: usar siempre `system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif` como respaldo inmediato).
- **Regla estricta para dinero y códigos:** aplicar `font-variant-numeric: tabular-nums;` en CSS (y `fontFeatureSettings = "tnum"` en Jetpack Compose) en:
  - Todo monto con **`S/`** (`S/ 25.00`, `S/ 1,420.50`).
  - Totales **Hoy / Ayer / 7 días**.
  - **Código de seguridad de Yape (3 dígitos)** solo visual.
  - Horas, contadores regresivos (`04:59`) y código de vinculación de 6 caracteres.

| Nivel | Web | Peso | Interlineado | Tracking | Uso |
|---|---|---|---|---|---|
| Monto Mostrador (Caja) | `clamp(2.5rem, 8vw, 4rem)` | `800` | `1.05` | `-0.03em` | Último pago recibido en Vista Caja |
| Hero Total Dueño | `clamp(2rem, 5vw, 2.75rem)` | `800` | `1.1` | `-0.03em` | Total del día en tarjeta gradiente |
| H1 / Título pantalla | `1.5rem` (`24px`) | `700`–`800` | `1.2` | `-0.02em` | Encabezado principal |
| H2 / Sección | `1.125rem` (`18px`) | `700` | `1.3` | `-0.015em` | Títulos de tarjeta / pestaña |
| Body | `0.9375rem` (`15px`) | `400`–`500` | `1.5` | `0` | Copy general, filas, formularios |
| Small / Label | `0.8125rem` (`13px`) | `600` | `1.4` | `0` | Etiquetas de campos, badges, subtítulos |
| Micro / Caption | `0.75rem` (`12px`) | `500` | `1.35` | `0.01em` | Horas, notas al pie, versión discreta |

---

## 5. Animaciones y micro-interacciones

| Animación | Duración | Curva | Detalle |
|---|---|---|---|
| Pulso *En vivo* (`pulse`) | `2.0s` infinito | `ease-in-out` | Halo verde `#10B981` (`scale 1 → 2.2`, `opacity 0.55 → 0`) alrededor del punto sólido |
| Destello nuevo cobro | `1.2s` una vez | `cubic-bezier(0.22, 1, 0.36, 1)` | Entrada suave `translateY(-8px) → 0` + halo Emerald temporal |
| Transición de pestañas (`Ingresar`/`Registrarse`, tabs panel) | `180ms`–`220ms` | `cubic-bezier(0.2, 0, 0, 1)` | Indicador deslizante + `opacity` / `translateX` leve |
| Skeleton shimmer | `1.4s` infinito | `ease-in-out` | Barrido `#F1F5F9 → #E2E8F0 → #F1F5F9` |
| Modal / Toast | `200ms` entrada / `150ms` salida | `cubic-bezier(0.2, 0, 0, 1)` | `scale(0.97) → 1` y `opacity 0 → 1` |
| Botón táctil (press) | `100ms` | `ease-out` | `scale(0.98)` |

> **Accesibilidad de movimiento:** respetar siempre `prefers-reduced-motion: reduce` en Web desactivando pulsos y desplazamientos continuos.

---

## 6. Accesibilidad (WCAG AA + uso en mostrador)

- **Áreas táctiles:** mínimo **`48dp × 48dp`** (`min-h-[48px]`) en botones, controles de trabajador, ícono ojo de contraseña/montos, tabs y checkboxes.
- **Contraste en mostrador:** montos `S/` y último pago en `#0F172A` sobre `#FFFFFF` (**>17:1**) o `#FFFFFF` sobre `#4F46E5` (**>6.2:1**). Texto secundario `#475569` sobre `#FFFFFF` (**>7.5:1**).
- **Lectores de pantalla / anuncios:**
  - En Web, marcar el contenedor del último pago con `aria-live="polite"`.
  - Todo botón solo-ícono (ojo mostrar/ocultar, copiar código, cerrar modal) lleva `aria-label` / `contentDescription` en español.
- **Regla sagrada del código de seguridad:** el código Yape de 3 dígitos es **solo visual temporal**, nunca se envía al motor de voz (TTS) ni se pronuncia en `aria-label` de lectura automática.
- **No depender solo del color:** los 4 estados de trabajador siempre muestran texto explícito + ícono + color.

---

## 7. Android Adaptive Icon (`108×108`, zona segura `66dp`)

Compatible con `minSdk = 29` (soporta gradientes `aapt:attr` y `<monochrome>` de Android 13+). Todas las formas del `foreground` se transforman desde la misma geometría exacta de `brand/pagoalert-mark.svg` dentro del círculo seguro central de **`66dp` de diámetro** (radio máximo ocupado: `~31.4dp < 33dp`).

### 7.1 `res/drawable/ic_launcher_background.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient
                android:type="linear"
                android:startX="0"
                android:startY="0"
                android:endX="108"
                android:endY="108">
                <item android:offset="0" android:color="#FF4F46E5" />
                <item android:offset="0.52" android:color="#FF6366F1" />
                <item android:offset="1" android:color="#FF7C3AED" />
            </gradient>
        </aapt:attr>
    </path>
    <!-- Brillo radial suave superior derecho -->
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient
                android:type="radial"
                android:centerX="82"
                android:centerY="22"
                android:gradientRadius="62">
                <item android:offset="0" android:color="#57A78BFA" />
                <item android:offset="1" android:color="#007C3AED" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
```

### 7.2 `res/drawable/ic_launcher_foreground.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <!-- Mapeo exacto de 512x512 -> zona segura central 66dp (centro 54,54; radio máx ~31.4dp) -->
    <group
        android:pivotX="249"
        android:pivotY="256"
        android:scaleX="0.165"
        android:scaleY="0.165"
        android:translateX="-195"
        android:translateY="-202">

        <!-- Ondas de sonido izquierda -->
        <path
            android:pathData="M 131.9,241.5 A 114,114 0 0,1 143.3,155"
            android:strokeColor="#FFFFFFFF"
            android:strokeAlpha="0.95"
            android:strokeWidth="20"
            android:strokeLineCap="round" />
        <path
            android:pathData="M 99,250.3 A 148,148 0 0,1 113.8,138"
            android:strokeColor="#FFFFFFFF"
            android:strokeAlpha="0.58"
            android:strokeWidth="18"
            android:strokeLineCap="round" />

        <!-- Ondas de sonido derecha -->
        <path
            android:pathData="M 340.7,155 A 114,114 0 0,1 352.1,241.5"
            android:strokeColor="#FFFFFFFF"
            android:strokeAlpha="0.95"
            android:strokeWidth="20"
            android:strokeLineCap="round" />
        <path
            android:pathData="M 370.2,138 A 148,148 0 0,1 385,250.3"
            android:strokeColor="#FFFFFFFF"
            android:strokeAlpha="0.58"
            android:strokeWidth="18"
            android:strokeLineCap="round" />

        <!-- Corona superior de la campana -->
        <path
            android:pathData="M 242,108 A 18,18 0 1,0 242,144 A 18,18 0 1,0 242,108 Z"
            android:fillColor="#FFFFFFFF" />

        <!-- Silueta campana-escudo -->
        <path
            android:pathData="M 242,138 C 188,138 158,176 158,224 C 158,262 143,285 130,300 C 120,312 128,330 144,330 L 340,330 C 356,330 364,312 354,300 C 341,285 326,262 326,224 C 326,176 296,138 242,138 Z"
            android:fillColor="#FFFFFFFF" />

        <!-- Badajo inferior -->
        <path
            android:pathData="M 216,344 L 268,344 A 26,26 0 0,1 216,344 Z"
            android:fillColor="#FFFFFFFF" />

        <!-- Halo blanco de la insignia de confirmación -->
        <path
            android:pathData="M 348,270 A 64,64 0 1,0 348,398 A 64,64 0 1,0 348,270 Z"
            android:fillColor="#FFFFFFFF" />

        <!-- Insignia Emerald -->
        <path
            android:pathData="M 348,280 A 54,54 0 1,0 348,388 A 54,54 0 1,0 348,280 Z">
            <aapt:attr name="android:fillColor">
                <gradient
                    android:type="linear"
                    android:startX="300"
                    android:startY="286"
                    android:endX="396"
                    android:endY="382">
                    <item android:offset="0" android:color="#FF34D399" />
                    <item android:offset="0.5" android:color="#FF10B981" />
                    <item android:offset="1" android:color="#FF059669" />
                </gradient>
            </aapt:attr>
        </path>

        <!-- Checkmark blanco -->
        <path
            android:pathData="M 322,335 L 340,353 L 375,316"
            android:strokeColor="#FFFFFFFF"
            android:strokeWidth="18"
            android:strokeLineCap="round"
            android:strokeLineJoin="round" />
    </group>
</vector>
```

### 7.3 `res/drawable/ic_launcher_monochrome.xml` (Android 13+ themed icons)

```xml
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group
        android:pivotX="249"
        android:pivotY="256"
        android:scaleX="0.165"
        android:scaleY="0.165"
        android:translateX="-195"
        android:translateY="-202">
        <path
            android:pathData="M 131.9,241.5 A 114,114 0 0,1 143.3,155"
            android:strokeColor="#FF000000"
            android:strokeWidth="22"
            android:strokeLineCap="round" />
        <path
            android:pathData="M 340.7,155 A 114,114 0 0,1 352.1,241.5"
            android:strokeColor="#FF000000"
            android:strokeWidth="22"
            android:strokeLineCap="round" />
        <path
            android:pathData="M 242,108 A 18,18 0 1,0 242,144 A 18,18 0 1,0 242,108 Z"
            android:fillColor="#FF000000" />
        <path
            android:pathData="M 242,138 C 188,138 158,176 158,224 C 158,262 143,285 130,300 C 120,312 128,330 144,330 L 340,330 C 356,330 364,312 354,300 C 341,285 326,262 326,224 C 326,176 296,138 242,138 Z"
            android:fillColor="#FF000000" />
        <path
            android:pathData="M 216,344 L 268,344 A 26,26 0 0,1 216,344 Z"
            android:fillColor="#FF000000" />
    </group>
</vector>
```

### 7.4 `res/mipmap-anydpi-v26/ic_launcher.xml` e `ic_launcher_round.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />
</adaptive-icon>
```

---

## 8. Glosario de textos amigables (español peruano)

**Regla de oro:** en pantallas para dueños y trabajadores está **prohibido** mostrar jerga técnica como `NLS`, `RE2`, `Regex`, `JWT`, `Token`, `ADB`, `HMAC`, `FCM`, `WebSocket`, `TTL`, `409`, `401` o `429`.

### 8.1 Traducción de conceptos técnicos

| Jerga técnica (NO usar) | Texto PagoAlert (SÍ usar) |
|---|---|
| `NLS` / `NotificationListenerService` | **Lectura de notificaciones de pago** |
| `owner_listener` | **Celular principal del dueño** / **Teléfono lector** |
| `worker` / `device` | **Trabajador** / **Equipo de caja** |
| `pairing_code` | **Código de vinculación** |
| `heartbeat` / `health` | **Estado en vivo** / **Señal del celular** |
| `WebSocket` desconectado | **Reconectando en vivo...** |
| `FCM` / `Push` | **Aviso en segundo plano** |
| `TTS` | **Voz de aviso** / **Lectura en voz alta** |
| `security_code` | **Código de seguridad (solo visual)** |
| `is_muted` / `muted_until` | **Silenciado por el dueño (solo visual)** |
| `is_paused` / `paused_until` | **Pausado por el dueño (sin alertas)** |
| `is_revoked` | **Acceso revocado** |
| `JWT` / `access_token` / `refresh_token` | **Tu sesión** |
| `TTL` expirado | **El código venció. Genera uno nuevo.** |
| `RE2` / `Regex` | *(Solo visible en `/admin` interno)* |
| `HMAC` / `ADB` / `URL del servidor` | *(Oculto detrás de 7 toques en la versión)* |
| `401 Unauthorized` | **Tu sesión venció. Vuelve a ingresar.** |
| `403 Forbidden` | **No tienes permiso para realizar esta acción.** |
| `409 Conflict` | **Este dato ya está registrado. Intenta iniciar sesión.** |
| `429 Too Many Requests` | **Demasiados intentos seguidos. Espera unos minutos.** |
| `500` / error de red | **No pudimos conectar. Revisa tu internet e intenta otra vez.** |
| `past_due` (suscripción) | **Plan por renovar (periodo de gracia)** |
| `suspended` (suscripción) | **Servicio en pausa por renovación pendiente** |

### 8.2 Textos recomendados de UI

- **Tagline principal:** *"Tus cobros de Yape y Plin, anunciados al instante."*
- **Roles:** **`Soy Dueño`** (*"Administra tu negocio, cobros y cajas"*) | **`Soy Trabajador`** / **`Vista Caja`** (*"Recibe y escucha pagos en mostrador"*).
- **Auth:**
  - Tabs: **`Ingresar`** | **`Registrarse`**
  - Enlace: **`¿Olvidaste tu contraseña?`**
  - Social: **`Continuar con Google`** / **`Registrarse con Google`**
  - Checkbox login: **`Recordar mi sesión`** (Web) / **`Recordar correo`** (Android)
  - Checkbox registro: **`Acepto los Términos y Condiciones`**
  - Teléfono peruano: label **`Celular`**, placeholder **`987 654 321`**, ayuda **`Ingresa tus 9 dígitos (con o sin +51).`**
  - PIN: label **`PIN de seguridad (4 dígitos)`**, ayuda **`Se pedirá para revocar cajas o cambios sensibles.`**
- **Controles por trabajador (3 acciones distintas):**
  - **Silenciar:** *"Solo apaga la voz y los avisos push. El trabajador sigue viendo los pagos en pantalla."*
  - **Pausar:** *"Detiene temporalmente todas las alertas hacia este equipo."*
  - **Revocar:** *"Desconecta y elimina este equipo de tu negocio. Tendrás que vincularlo de nuevo."*
- **Banners en Vista Caja / Trabajador:**
  - Silenciado por dueño: **`Silenciado por el dueño (solo visual)`**
  - Silenciado local: **`Audio silenciado en este equipo`**
  - Pausado por dueño: **`Pausado por el dueño — no recibirás nuevas alertas`**
  - Dueño sin señal: **`Celular del dueño sin señal`**
  - Revocado: **`Tu acceso fue retirado por el dueño`**
- **Estados vacíos amigables:**
  - Sin cobros hoy: **`Aún no hay cobros hoy`** — *"Cuando llegue un Yape o Plin aparecerá aquí al instante."*
  - Sin trabajadores: **`Tu negocio aún no tiene cajas vinculadas`** — *"Agrega un trabajador para que escuche los cobros en mostrador."*
- **Acciones locales de caja:** **`Silenciar audio`** / **`Activar audio`** · **`Probar sonido`** · **`Repetir último`**
- **Frase de prueba de sonido (prohibido incluir código de 3 dígitos):** *"Prueba de sonido de PagoAlert. Tus cobros se escucharán así."*
