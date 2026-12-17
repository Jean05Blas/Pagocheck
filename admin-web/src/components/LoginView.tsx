import { useState, type FormEvent } from 'react';
import {
  checkHealthReady,
  ownerWebLogin,
  pairWorkerWeb,
} from '../api/adminClient';
import type { OwnerWebLoginResponse, WorkerPairResponse } from '../types';

type LoginMode = 'owner' | 'worker' | 'admin_key';

interface LoginViewProps {
  apiUrl: string;
  onChangeApiUrl: (nextUrl: string) => void;
  onOwnerLoggedIn: (res: OwnerWebLoginResponse) => void;
  onWorkerPaired: (res: WorkerPairResponse) => void;
  onAdminKeyLogin: (adminKey: string, demoMode: boolean) => void;
}

function getOrCreateBrowserDeviceHash(): string {
  const key = 'yape_web_caja_device_hash';
  const existing = localStorage.getItem(key);
  if (existing && existing.length >= 16) return existing;
  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  localStorage.setItem(key, randomHex);
  return randomHex;
}

export function LoginView({
  apiUrl,
  onChangeApiUrl,
  onOwnerLoggedIn,
  onWorkerPaired,
  onAdminKeyLogin,
}: LoginViewProps) {
  const [mode, setMode] = useState<LoginMode>('owner');
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [healthStatus, setHealthStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  // Owner login state
  const [ownerPhone, setOwnerPhone] = useState('+51');
  const [ownerPin, setOwnerPin] = useState('');

  // Worker pairing state
  const [pairCode, setPairCode] = useState('');
  const [deviceName, setDeviceName] = useState('Caja Web Navegador');

  // Direct Admin Key state
  const [directAdminKey, setDirectAdminKey] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleTestHealth = async () => {
    setCheckingHealth(true);
    setHealthStatus(null);
    try {
      const res = await checkHealthReady(apiUrl);
      setHealthStatus({
        ok: true,
        msg: `Servidor listo (${res.status || 'ok'})`,
      });
    } catch (err) {
      setHealthStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Servidor no disponible',
      });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleOwnerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const phone = ownerPhone.replace(/\s+/g, '');
    if (phone.length < 6) {
      setError('Ingresa el número de celular del dueño.');
      return;
    }
    if (!/^\d{4}$/.test(ownerPin)) {
      setError('El PIN debe tener exactamente 4 dígitos.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await ownerWebLogin(apiUrl, { owner_phone: phone, pin: ownerPin });
      onOwnerLoggedIn(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWorkerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = pairCode.trim().toUpperCase();
    if (code.length < 4) {
      setError('Ingresa el código de vinculación de 6 caracteres.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await pairWorkerWeb(apiUrl, {
        code,
        device_name: deviceName.trim() || 'Caja Web Navegador',
        android_id_hash: getOrCreateBrowserDeviceHash(),
      });
      onWorkerPaired(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo vincular la caja.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!directAdminKey.trim()) {
      setError('Ingresa la X-Admin-Key del servidor.');
      return;
    }
    onAdminKeyLogin(directAdminKey.trim(), false);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-logo">Y/P</div>
          <div>
            <h1>Yape &amp; Plin Voz</h1>
            <p className="muted">Portal Web Unificado — Dueño, Caja y Operación</p>
          </div>
        </div>

        <div className="segmented-tabs-3" role="tablist">
          <button
            type="button"
            className={`seg-btn ${mode === 'owner' ? 'active' : ''}`}
            onClick={() => {
              setMode('owner');
              setError(null);
            }}
          >
            Soy Dueño
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'worker' ? 'active' : ''}`}
            onClick={() => {
              setMode('worker');
              setError(null);
            }}
          >
            Vista Caja
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'admin_key' ? 'active' : ''}`}
            onClick={() => {
              setMode('admin_key');
              setError(null);
            }}
          >
            Operador Admin
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {mode === 'owner' && (
          <form onSubmit={handleOwnerSubmit} className="form-stack">
            <p className="muted">
              Ingresa con el celular y PIN de 4 dígitos registrados en tu app Dueño.
            </p>
            <label className="field">
              <span>Celular del dueño</span>
              <input
                type="tel"
                placeholder="+51987654321"
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                required
                autoFocus
              />
            </label>
            <label className="field">
              <span>PIN de 4 dígitos</span>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="••••"
                value={ownerPin}
                onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                required
              />
            </label>
            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              {submitting ? 'Ingresando...' : 'Entrar al Portal Dueño'}
            </button>
          </form>
        )}

        {mode === 'worker' && (
          <form onSubmit={handleWorkerSubmit} className="form-stack">
            <p className="muted">
              Vincula esta pantalla como receptor de solo lectura/voz de caja usando un código temporal de 6 caracteres.
            </p>
            <label className="field">
              <span>Código de vinculación</span>
              <input
                type="text"
                className="mono"
                maxLength={10}
                placeholder="Ej. A7K9P2"
                value={pairCode}
                onChange={(e) => setPairCode(e.target.value.toUpperCase())}
                required
              />
            </label>
            <label className="field">
              <span>Nombre de esta caja</span>
              <input
                type="text"
                placeholder="Caja Principal Web"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              {submitting ? 'Vinculando...' : 'Conectar Vista Caja'}
            </button>
          </form>
        )}

        {mode === 'admin_key' && (
          <form onSubmit={handleAdminSubmit} className="form-stack">
            <p className="muted">
              Acceso directo de operador para monitorear los locales, gestionar cobros manuales y publicar Regex.
            </p>
            <label className="field">
              <span>X-Admin-Key</span>
              <input
                type="password"
                className="mono"
                placeholder="Clave de administrador"
                value={directAdminKey}
                onChange={(e) => setDirectAdminKey(e.target.value)}
              />
            </label>
            <div className="row-actions-stretch">
              <button type="submit" className="btn btn-primary btn-full">
                Entrar al Panel Admin
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onAdminKeyLogin('', true)}
                title="Explorar pantallas Admin con datos de ejemplo en memoria"
              >
                Demo Local
              </button>
            </div>
          </form>
        )}

        <div className="login-server-box">
          <button
            type="button"
            className="btn-link"
            onClick={() => setShowServerConfig((v) => !v)}
          >
            {showServerConfig ? '▾ Ocultar configuración de servidor' : '▸ Configurar URL del servidor (avanzado)'}
          </button>

          {showServerConfig && (
            <div className="form-stack" style={{ marginTop: 10 }}>
              <label className="field">
                <span>URL Backend (vacío = mismo origen / proxy /v1)</span>
                <input
                  type="text"
                  className="mono"
                  placeholder="https://tu-app.onrender.com (o vacío)"
                  value={apiUrl}
                  onChange={(e) => onChangeApiUrl(e.target.value)}
                />
              </label>
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => void handleTestHealth()}
                  disabled={checkingHealth}
                >
                  {checkingHealth ? 'Probando...' : 'Probar /health/ready'}
                </button>
                {healthStatus && (
                  <span className={healthStatus.ok ? 'text-success-sm' : 'text-danger'}>
                    {healthStatus.msg}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
