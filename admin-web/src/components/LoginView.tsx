import { useEffect, useState, type FormEvent } from 'react';
import {
  BellRing,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Monitor,
  ShieldCheck,
  Store,
} from 'lucide-react';
import {
  ApiError,
  fetchPublicConfig,
  ownerFirebaseLogin,
  ownerFirebaseRegister,
  pairWorkerWeb,
} from '../api/adminClient';
import {
  firebaseRegisterEmail,
  firebaseSendPasswordReset,
  firebaseSignInEmail,
  firebaseSignInGoogle,
  mapFirebaseErrorToSpanish,
  type FirebasePublicConfig,
} from '../lib/firebase';
import type { OwnerSessionResponse, WorkerPairResponse } from '../types';
import { normalizePeruPhoneInput } from '../utils/format';
import { TermsModal } from './TermsModal';

type PortalRole = 'owner' | 'worker';
type OwnerAuthTab = 'login' | 'register';

interface LoginViewProps {
  apiUrl: string;
  onOwnerLoggedIn: (session: OwnerSessionResponse, rememberMe: boolean) => void;
  onWorkerPaired: (session: WorkerPairResponse) => void;
}

const REMEMBER_EMAIL_KEY = 'pagoalert_remembered_email';
const REMEMBER_CHECKED_KEY = 'pagoalert_remember_checked';

function getOrCreateBrowserDeviceHash(): string {
  const key = 'pagoalert_web_caja_device_hash';
  const existing = localStorage.getItem(key);
  if (existing && existing.length >= 16) return existing;
  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  localStorage.setItem(key, randomHex);
  return randomHex;
}

function GoogleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.57-5.15 3.57-8.66z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3.01c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.11A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.11z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.28 6.61l4 3.11C6.23 6.88 8.88 4.77 12 4.77z"
      />
    </svg>
  );
}

export function LoginView({ apiUrl, onOwnerLoggedIn, onWorkerPaired }: LoginViewProps) {
  const [role, setRole] = useState<PortalRole>('owner');
  const [authTab, setAuthTab] = useState<OwnerAuthTab>('login');

  // Public config
  const [firebaseCfg, setFirebaseCfg] = useState<FirebasePublicConfig | null>(null);
  const [inviteCodeRequired, setInviteCodeRequired] = useState(false);
  const [termsVersion, setTermsVersion] = useState('2026-12-v1');
  const [configLoaded, setConfigLoaded] = useState(false);

  // Owner Login / Register form
  const [email, setEmail] = useState(() => localStorage.getItem(REMEMBER_EMAIL_KEY) || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(
    () => localStorage.getItem(REMEMBER_CHECKED_KEY) !== 'false',
  );
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);

  // Guided onboarding step (when Firebase user has no business yet)
  const [pendingIdToken, setPendingIdToken] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [pin, setPin] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  // Forgot password inline mode
  const [resetMode, setResetMode] = useState(false);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // Worker Caja form
  const [pairCode, setPairCode] = useState('');
  const [deviceName, setDeviceName] = useState('Caja Principal Web');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchPublicConfig(apiUrl).then((cfg) => {
      setFirebaseCfg(cfg.firebase);
      setInviteCodeRequired(cfg.invite_code_required);
      setTermsVersion(cfg.terms_version || '2026-12-v1');
      setConfigLoaded(true);
    });
  }, [apiUrl]);

  const persistEmailPreference = (userEmail: string) => {
    localStorage.setItem(REMEMBER_CHECKED_KEY, String(rememberMe));
    if (rememberMe && userEmail.trim()) {
      localStorage.setItem(REMEMBER_EMAIL_KEY, userEmail.trim());
    } else {
      localStorage.removeItem(REMEMBER_EMAIL_KEY);
    }
  };

  const completeFirebaseLoginFlow = async (
    idToken: string,
    userEmail: string | null,
    isFromRegisterTab: boolean,
  ) => {
    const res = await ownerFirebaseLogin(apiUrl, { id_token: idToken, client_type: 'web' });
    if ('needs_onboarding' in res && res.needs_onboarding) {
      setPendingIdToken(idToken);
      setPendingEmail(res.email ?? userEmail);
      if (isFromRegisterTab) setAcceptedTerms(true);
      return;
    }
    onOwnerLoggedIn(res, rememberMe);
  };

  const handleOwnerEmailAuth = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetSuccess(null);

    if (!firebaseCfg) {
      setError(
        'El acceso por correo aún se está configurando en el servidor. Intenta en unos momentos.',
      );
      return;
    }
    if (!email.trim() || !password) {
      setError('Ingresa tu correo y contraseña.');
      return;
    }
    if (authTab === 'register' && !acceptedTerms) {
      setError('Debes aceptar los Términos y Condiciones para crear tu cuenta.');
      return;
    }

    setSubmitting(true);
    try {
      const outcome =
        authTab === 'login'
          ? await firebaseSignInEmail(firebaseCfg, email, password, rememberMe)
          : await firebaseRegisterEmail(firebaseCfg, email, password, rememberMe);
      persistEmailPreference(outcome.email || email);
      await completeFirebaseLoginFlow(outcome.idToken, outcome.email, authTab === 'register');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(mapFirebaseErrorToSpanish(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAuth = async () => {
    setError(null);
    setResetSuccess(null);

    if (!firebaseCfg) {
      setError(
        'El acceso con Google aún se está habilitando en el servidor. Intenta en unos momentos.',
      );
      return;
    }
    if (authTab === 'register' && !acceptedTerms) {
      setError('Marca la casilla de Términos y Condiciones antes de registrarte con Google.');
      return;
    }

    setSubmitting(true);
    try {
      const outcome = await firebaseSignInGoogle(firebaseCfg, rememberMe);
      if (outcome.email) persistEmailPreference(outcome.email);
      await completeFirebaseLoginFlow(outcome.idToken, outcome.email, authTab === 'register');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(mapFirebaseErrorToSpanish(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetSuccess(null);
    if (!firebaseCfg) {
      setError('El servicio de recuperación aún no está listo en el servidor.');
      return;
    }
    if (!email.trim()) {
      setError('Ingresa el correo de tu cuenta para enviarte el enlace.');
      return;
    }
    setSubmitting(true);
    try {
      await firebaseSendPasswordReset(firebaseCfg, email);
      setResetSuccess(
        'Listo. Revisa tu bandeja de entrada (o spam) para restablecer tu contraseña.',
      );
    } catch (err) {
      setError(mapFirebaseErrorToSpanish(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOnboardingSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!pendingIdToken) return;
    if (businessName.trim().length < 2) {
      setError('Ingresa el nombre de tu negocio.');
      return;
    }
    const cleanPhone = normalizePeruPhoneInput(ownerPhone);
    if (!/^9\d{8}$/.test(cleanPhone)) {
      setError('Ingresa un celular peruano válido de 9 dígitos (ej. 987 654 321).');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setError('El PIN de seguridad debe tener exactamente 4 dígitos.');
      return;
    }
    if (!acceptedTerms) {
      setError('Debes aceptar los Términos y Condiciones para finalizar.');
      return;
    }
    if (inviteCodeRequired && !inviteCode.trim()) {
      setError('Ingresa tu código de invitación.');
      return;
    }

    setSubmitting(true);
    try {
      const session = await ownerFirebaseRegister(apiUrl, {
        id_token: pendingIdToken,
        business_name: businessName.trim(),
        owner_phone: cleanPhone,
        pin,
        client_type: 'web',
        ...(inviteCode.trim() ? { invite_code: inviteCode.trim() } : {}),
      });
      onOwnerLoggedIn(session, rememberMe);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos registrar tu negocio.');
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
        device_name: deviceName.trim() || 'Caja Principal Web',
        android_id_hash: getOrCreateBrowserDeviceHash(),
      });
      onWorkerPaired(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'El código no es válido o ya venció.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pa-login-shell">
      {/* Desktop Showcase */}
      <aside className="pa-login-showcase">
        <div className="brand">
          <img src="/pagoalert-mark.svg" alt="PagoAlert" className="brand-mark-img" />
          <div>
            <div className="brand-title" style={{ color: '#FFFFFF', fontSize: 20 }}>
              PagoAlert
            </div>
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.8)' }}>
              Alertas de cobro en tiempo real
            </div>
          </div>
        </div>

        <div className="form-stack" style={{ gap: 20 }}>
          <h2 className="pa-showcase-headline">
            Tus cobros de Yape y Plin, anunciados al instante.
          </h2>
          <p className="pa-showcase-lead">
            Evita prestar el celular del negocio o pedir capturas a cada cliente. Conecta tus cajas
            en segundos y controla todo desde un solo lugar.
          </p>

          <div className="pa-mock-card" aria-hidden="true">
            <div className="panel-card-header">
              <span className="pa-live-pill is-live">
                <span className="pa-live-dot" />
                En vivo en mostrador
              </span>
              <span className="pill-provider pa-pill-yape">Yape</span>
            </div>
            <div className="pa-mock-amount pa-tnum">S/ 28.50</div>
            <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.92)' }}>
              <strong>María Fernández</strong> · hace unos segundos
            </div>
          </div>

          <ul className="pa-feature-list">
            <li>
              <CheckCircle2 size={18} color="#34D399" />
              Compatible con Yape y Plin (BCP, Interbank, BBVA, Scotiabank, BanBif)
            </li>
            <li>
              <ShieldCheck size={18} color="#34D399" />
              Código de seguridad de 3 dígitos solo visible en pantalla, nunca en voz alta
            </li>
            <li>
              <BellRing size={18} color="#34D399" />
              Silencia, pausa o revoca el acceso de cualquier caja con un toque
            </li>
          </ul>
        </div>

        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.72)' }}>
          PagoAlert Piloto Perú · Privacidad y control para tu negocio
        </div>
      </aside>

      {/* Main Form */}
      <main className="pa-login-main">
        <div className="login-card">
          <div className="panel-card-header">
            <img src="/pagoalert-logo.svg" alt="PagoAlert" className="brand-logo-img" />
          </div>

          {!pendingIdToken ? (
            <>
              <div className="role-pill-switch" role="tablist" aria-label="Tipo de acceso">
                <button
                  type="button"
                  role="tab"
                  aria-selected={role === 'owner'}
                  className={`role-pill-btn ${role === 'owner' ? 'active' : ''}`}
                  onClick={() => {
                    setRole('owner');
                    setError(null);
                    setResetSuccess(null);
                  }}
                >
                  <Store size={17} />
                  Soy Dueño
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={role === 'worker'}
                  className={`role-pill-btn ${role === 'worker' ? 'active' : ''}`}
                  onClick={() => {
                    setRole('worker');
                    setError(null);
                    setResetSuccess(null);
                  }}
                >
                  <Monitor size={17} />
                  Vista Caja
                </button>
              </div>

              {error && <div className="alert alert-error">{error}</div>}
              {resetSuccess && <div className="alert alert-success">{resetSuccess}</div>}

              {role === 'owner' && (
                <>
                  {!resetMode ? (
                    <>
                      <div className="auth-tabs-underline" role="tablist">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={authTab === 'login'}
                          className={`auth-tab-btn ${authTab === 'login' ? 'active' : ''}`}
                          onClick={() => {
                            setAuthTab('login');
                            setError(null);
                          }}
                        >
                          Ingresar
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={authTab === 'register'}
                          className={`auth-tab-btn ${authTab === 'register' ? 'active' : ''}`}
                          onClick={() => {
                            setAuthTab('register');
                            setError(null);
                          }}
                        >
                          Registrarse
                        </button>
                      </div>

                      {configLoaded && !firebaseCfg && (
                        <div className="alert alert-warning">
                          <span>
                            El acceso con correo y Google aún se está habilitando en el servidor.
                          </span>
                        </div>
                      )}

                      <form onSubmit={handleOwnerEmailAuth} className="form-stack">
                        <label className="field">
                          <span>Correo electrónico</span>
                          <input
                            type="email"
                            placeholder="tucorreo@ejemplo.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            required
                            autoComplete="email"
                          />
                        </label>

                        <label className="field">
                          <span>Contraseña</span>
                          <div className="pa-input-wrap">
                            <input
                              type={showPassword ? 'text' : 'password'}
                              placeholder={
                                authTab === 'register' ? 'Mínimo 6 caracteres' : 'Tu contraseña'
                              }
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              required
                              autoComplete={
                                authTab === 'register' ? 'new-password' : 'current-password'
                              }
                            />
                            <button
                              type="button"
                              className="pa-input-eye"
                              onClick={() => setShowPassword((v) => !v)}
                              aria-label={
                                showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'
                              }
                            >
                              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                          </div>
                        </label>

                        {authTab === 'login' ? (
                          <div className="panel-card-header">
                            <label className="checkbox-row">
                              <input
                                type="checkbox"
                                checked={rememberMe}
                                onChange={(e) => setRememberMe(e.target.checked)}
                              />
                              <span>Recordar mi sesión</span>
                            </label>
                            <button
                              type="button"
                              className="btn-link"
                              onClick={() => {
                                setResetMode(true);
                                setError(null);
                                setResetSuccess(null);
                              }}
                            >
                              ¿Olvidaste tu contraseña?
                            </button>
                          </div>
                        ) : (
                          <label className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={acceptedTerms}
                              onChange={(e) => setAcceptedTerms(e.target.checked)}
                            />
                            <span>
                              Acepto los{' '}
                              <button
                                type="button"
                                className="btn-link"
                                onClick={(ev) => {
                                  ev.preventDefault();
                                  setTermsModalOpen(true);
                                }}
                              >
                                Términos y Condiciones (versión piloto)
                              </button>
                            </span>
                          </label>
                        )}

                        <button
                          type="submit"
                          className="btn btn-primary btn-full"
                          disabled={submitting}
                        >
                          {submitting
                            ? 'Conectando...'
                            : authTab === 'login'
                              ? 'Ingresar'
                              : 'Crear cuenta'}
                        </button>
                      </form>

                      <div className="pa-divider">o</div>

                      <button
                        type="button"
                        className="btn btn-google btn-full"
                        onClick={() => void handleGoogleAuth()}
                        disabled={submitting}
                      >
                        <GoogleGlyph />
                        {authTab === 'login'
                          ? 'Continuar con Google'
                          : 'Registrarse con Google'}
                      </button>
                    </>
                  ) : (
                    <form onSubmit={handleSendReset} className="form-stack">
                      <div className="panel-card-header">
                        <h2 style={{ fontSize: 17 }}>Recuperar contraseña</h2>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => {
                            setResetMode(false);
                            setError(null);
                            setResetSuccess(null);
                          }}
                        >
                          Volver a ingresar
                        </button>
                      </div>
                      <p className="pa-muted">
                        Ingresa el correo con el que te registraste y te enviaremos un enlace para
                        crear una nueva contraseña.
                      </p>
                      <label className="field">
                        <span>Correo electrónico</span>
                        <input
                          type="email"
                          placeholder="tucorreo@ejemplo.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                      </label>
                      <button
                        type="submit"
                        className="btn btn-primary btn-full"
                        disabled={submitting}
                      >
                        {submitting ? 'Enviando...' : 'Enviar enlace de recuperación'}
                      </button>
                    </form>
                  )}
                </>
              )}

              {role === 'worker' && (
                <form onSubmit={handleWorkerSubmit} className="form-stack">
                  <p className="pa-muted">
                    Conecta esta pantalla en mostrador usando el código temporal de 6 caracteres que
                    generó el dueño.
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
            </>
          ) : (
            <form onSubmit={handleOnboardingSubmit} className="form-stack">
              <div>
                <h2 style={{ fontSize: 18, fontWeight: 800 }}>Completa tu negocio</h2>
                <p className="pa-muted">
                  {pendingEmail ? `Cuenta: ${pendingEmail} · ` : ''}Último paso para activar tus
                  alertas.
                </p>
              </div>

              {error && <div className="alert alert-error">{error}</div>}

              <label className="field">
                <span>Nombre del negocio *</span>
                <input
                  type="text"
                  placeholder="Ej. Bodega Doña Rosa"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                  autoFocus
                />
              </label>

              <label className="field">
                <span>Celular *</span>
                <input
                  type="tel"
                  placeholder="987 654 321"
                  value={ownerPhone}
                  onChange={(e) => setOwnerPhone(e.target.value)}
                  required
                />
                <span className="field-hint">Ingresa tus 9 dígitos (con o sin +51).</span>
              </label>

              <label className="field">
                <span>PIN de seguridad (4 dígitos) *</span>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                />
                <span className="field-hint">
                  Se pedirá para revocar cajas o cambios sensibles.
                </span>
              </label>

              {inviteCodeRequired && (
                <label className="field">
                  <span>Código de invitación *</span>
                  <input
                    type="text"
                    className="mono"
                    placeholder="Código proporcionado por soporte"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.trim())}
                    required
                  />
                </label>
              )}

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                />
                <span>
                  Acepto los{' '}
                  <button
                    type="button"
                    className="btn-link"
                    onClick={(ev) => {
                      ev.preventDefault();
                      setTermsModalOpen(true);
                    }}
                  >
                    Términos y Condiciones (versión piloto)
                  </button>
                </span>
              </label>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setPendingIdToken(null);
                    setError(null);
                  }}
                >
                  Cambiar cuenta
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  <Lock size={16} />
                  {submitting ? 'Guardando...' : 'Crear mi negocio'}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      <TermsModal
        open={termsModalOpen}
        termsVersion={termsVersion}
        onClose={() => setTermsModalOpen(false)}
        onAccept={() => setAcceptedTerms(true)}
      />
    </div>
  );
}
