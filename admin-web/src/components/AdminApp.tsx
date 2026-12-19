import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, Shield } from 'lucide-react';
import {
  adminFirebaseLogin,
  ApiError,
  createRegexRule,
  createTenant,
  fetchAuditLogs,
  fetchOverview,
  fetchPublicConfig,
  fetchRegexRules,
  testRegexRule,
  updateTenantSubscription,
  type AdminClientConfig,
} from '../api/adminClient';
import {
  firebaseSendPasswordReset,
  firebaseSignInEmail,
  firebaseSignInGoogle,
  firebaseSignOutSafe,
  mapFirebaseErrorToSpanish,
  type FirebasePublicConfig,
} from '../lib/firebase';
import type {
  AdminTenantItem,
  AuditLogItem,
  CreateRegexRulePayload,
  CreateTenantPayload,
  OverviewResponse,
  RegexRuleItem,
  TestRegexPayload,
  TestRegexResponse,
  UpdateSubscriptionPayload,
} from '../types';
import { AuditLogsView } from './AuditLogsView';
import { CreateTenantModal } from './CreateTenantModal';
import { MonitorView } from './MonitorView';
import { RegexView } from './RegexView';
import { SubscriptionModal } from './SubscriptionModal';
import { SubscriptionsView } from './SubscriptionsView';

type AdminTabId = 'monitor' | 'subscriptions' | 'regex' | 'audit';
type AdminAuthState =
  | { kind: 'none' }
  | { kind: 'key'; adminKey: string }
  | { kind: 'bearer'; token: string; email?: string | null };

const ADMIN_SESSION_KEY = 'pagoalert_superadmin_session';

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

interface AdminAppProps {
  apiUrl: string;
}

export function AdminApp({ apiUrl }: AdminAppProps) {
  const [auth, setAuth] = useState<AdminAuthState>(() => {
    try {
      const raw = sessionStorage.getItem(ADMIN_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AdminAuthState;
        if (parsed && parsed.kind !== 'none') return parsed;
      }
    } catch {
      // Ignore invalid session storage
    }
    return { kind: 'none' };
  });

  const [firebaseCfg, setFirebaseCfg] = useState<FirebasePublicConfig | null>(null);
  const [loginMethod, setLoginMethod] = useState<'firebase' | 'key'>('firebase');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [adminKeyInput, setAdminKeyInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [resetMode, setResetMode] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTabId>('monitor');
  const [overview, setOverview] = useState<OverviewResponse>({
    summary: {
      total_tenants: 0,
      online_count: 0,
      verifying_count: 0,
      offline_count: 0,
      active_trials: 0,
      past_due_count: 0,
      suspended_count: 0,
    },
    tenants: [],
  });
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [regexVersion, setRegexVersion] = useState(0);
  const [regexRules, setRegexRules] = useState<RegexRuleItem[]>([]);
  const [loadingRegex, setLoadingRegex] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState<number | undefined>(undefined);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditTenantId, setAuditTenantId] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditOffset, setAuditOffset] = useState(0);
  const auditLimit = 30;

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [subModalTenant, setSubModalTenant] = useState<AdminTenantItem | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void fetchPublicConfig(apiUrl).then((cfg) => {
      setFirebaseCfg(cfg.firebase);
    });
  }, [apiUrl]);

  useEffect(() => {
    if (auth.kind === 'none') {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } else {
      sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(auth));
    }
  }, [auth]);

  const clientConfig: AdminClientConfig = useMemo(() => {
    if (auth.kind === 'key') return { baseUrl: apiUrl, adminKey: auth.adminKey };
    if (auth.kind === 'bearer') return { baseUrl: apiUrl, bearerToken: auth.token };
    return { baseUrl: apiUrl };
  }, [apiUrl, auth]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const handleAdminLogout = useCallback(async () => {
    await firebaseSignOutSafe(firebaseCfg);
    setAuth({ kind: 'none' });
    setGlobalError(null);
  }, [firebaseCfg]);

  const handleAdminAuthExpired = useCallback(() => {
    setAuth({ kind: 'none' });
    setAuthError('Tu sesión de operador venció. Vuelve a ingresar.');
    setGlobalError(null);
  }, []);

  const loadOverview = useCallback(async () => {
    if (auth.kind === 'none') return;
    setLoadingOverview(true);
    try {
      const data = await fetchOverview(clientConfig);
      setOverview(data);
      setGlobalError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleAdminAuthExpired();
        return;
      }
      if (err instanceof ApiError && err.status === 403) {
        setGlobalError('Credenciales de operador inválidas o sin permisos.');
      } else {
        setGlobalError(err instanceof Error ? err.message : 'Error cargando locales');
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [auth.kind, clientConfig, handleAdminAuthExpired]);

  const loadRegex = useCallback(async () => {
    if (auth.kind === 'none') return;
    setLoadingRegex(true);
    try {
      const data = await fetchRegexRules(clientConfig);
      setRegexVersion(data.version);
      setRegexRules(data.rules);
      setGlobalError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleAdminAuthExpired();
        return;
      }
      setGlobalError(err instanceof Error ? err.message : 'Error cargando reglas Regex');
    } finally {
      setLoadingRegex(false);
    }
  }, [auth.kind, clientConfig, handleAdminAuthExpired]);

  const loadAuditLogs = useCallback(async () => {
    if (auth.kind === 'none') return;
    setLoadingAudit(true);
    try {
      const data = await fetchAuditLogs(clientConfig, {
        tenant_id: auditTenantId || undefined,
        action: auditAction || undefined,
        limit: auditLimit,
        offset: auditOffset,
      });
      setAuditLogs(data.items);
      setAuditTotal(data.total);
      setGlobalError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleAdminAuthExpired();
        return;
      }
      setGlobalError(err instanceof Error ? err.message : 'Error cargando logs');
    } finally {
      setLoadingAudit(false);
    }
  }, [auth.kind, clientConfig, auditTenantId, auditAction, auditOffset, handleAdminAuthExpired]);

  useEffect(() => {
    if (auth.kind !== 'none') {
      void loadOverview();
    }
  }, [auth.kind, loadOverview]);

  useEffect(() => {
    if (auth.kind === 'none') return;
    if (activeTab === 'regex') void loadRegex();
    if (activeTab === 'audit') void loadAuditLogs();
  }, [auth.kind, activeTab, loadRegex, loadAuditLogs]);

  useEffect(() => {
    if (auth.kind === 'none' || !autoRefresh || activeTab !== 'monitor') return;
    const id = window.setInterval(() => void loadOverview(), 15_000);
    return () => window.clearInterval(id);
  }, [auth.kind, autoRefresh, activeTab, loadOverview]);

  const handleFirebaseEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!firebaseCfg) {
      setAuthError('El inicio de sesión con correo aún no está configurado en el servidor. Usa Clave de Operador.');
      return;
    }
    setAuthBusy(true);
    try {
      const outcome = await firebaseSignInEmail(firebaseCfg, email, password, false);
      const res = await adminFirebaseLogin(apiUrl, outcome.idToken);
      const token = res.admin_token || res.access_token;
      if (!res.admin_authorized || !token) {
        setAuthError('Tu correo no está autorizado como operador.');
        return;
      }
      setAuth({ kind: 'bearer', token, email: res.email ?? outcome.email });
    } catch (err) {
      if (err instanceof ApiError) {
        setAuthError(err.message);
      } else {
        setAuthError(mapFirebaseErrorToSpanish(err));
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFirebaseGoogleLogin = async () => {
    setAuthError(null);
    if (!firebaseCfg) {
      setAuthError('Google Sign-In aún no está configurado en el servidor. Usa Clave de Operador.');
      return;
    }
    setAuthBusy(true);
    try {
      const outcome = await firebaseSignInGoogle(firebaseCfg, false);
      const res = await adminFirebaseLogin(apiUrl, outcome.idToken);
      const token = res.admin_token || res.access_token;
      if (!res.admin_authorized || !token) {
        setAuthError('Esta cuenta Google no está autorizada como operador.');
        return;
      }
      setAuth({ kind: 'bearer', token, email: res.email ?? outcome.email });
    } catch (err) {
      if (err instanceof ApiError) {
        setAuthError(err.message);
      } else {
        setAuthError(mapFirebaseErrorToSpanish(err));
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminPasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setResetNotice(null);
    if (!firebaseCfg) {
      setAuthError('El servicio de recuperación aún no está listo en el servidor.');
      return;
    }
    if (!email.trim()) {
      setAuthError('Ingresa tu correo de operador para enviarte el enlace.');
      return;
    }
    setAuthBusy(true);
    try {
      await firebaseSendPasswordReset(firebaseCfg, email);
      setResetNotice('Listo. Revisa tu correo para restablecer la contraseña.');
    } catch (err) {
      setAuthError(mapFirebaseErrorToSpanish(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleKeySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const trimmed = adminKeyInput.trim();
    if (!trimmed) {
      setAuthError('Ingresa la clave de operador.');
      return;
    }
    setAuthBusy(true);
    try {
      await fetchOverview({ baseUrl: apiUrl, adminKey: trimmed });
      setAuth({ kind: 'key', adminKey: trimmed });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Clave de operador inválida.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateTenant = async (payload: CreateTenantPayload) => {
    await createTenant(clientConfig, payload);
    showToast(`Negocio "${payload.business_name}" creado correctamente.`);
    await loadOverview();
  };

  const handleUpdateSubscription = async (
    tenantId: string,
    payload: UpdateSubscriptionPayload,
  ) => {
    await updateTenantSubscription(clientConfig, tenantId, payload);
    showToast('Suscripción actualizada.');
    await loadOverview();
  };

  const handleCreateRegexRule = async (payload: CreateRegexRulePayload) => {
    await createRegexRule(clientConfig, payload);
    showToast('Nueva regla Regex publicada.');
    await loadRegex();
  };

  const handleTestRegex = async (payload: TestRegexPayload): Promise<TestRegexResponse> => {
    return testRegexRule(clientConfig, payload);
  };

  if (auth.kind === 'none') {
    return (
      <div className="pa-login-main" style={{ minHeight: '100vh', background: '#0F172A' }}>
        <div className="login-card">
          <div className="brand">
            <img src="/pagoalert-mark.svg" alt="PagoAlert" className="brand-mark-img" />
            <div>
              <div className="brand-title">PagoAlert Operador</div>
              <div className="brand-sub">Consola interna de administración</div>
            </div>
          </div>

          <div className="role-pill-switch">
            <button
              type="button"
              className={`role-pill-btn ${loginMethod === 'firebase' ? 'active' : ''}`}
              onClick={() => {
                setLoginMethod('firebase');
                setAuthError(null);
              }}
            >
              <Shield size={16} />
              Correo / Google
            </button>
            <button
              type="button"
              className={`role-pill-btn ${loginMethod === 'key' ? 'active' : ''}`}
              onClick={() => {
                setLoginMethod('key');
                setAuthError(null);
              }}
            >
              <KeyRound size={16} />
              Clave Admin
            </button>
          </div>

          {authError && <div className="alert alert-error">{authError}</div>}
          {resetNotice && <div className="alert alert-success">{resetNotice}</div>}

          {loginMethod === 'firebase' ? (
            resetMode ? (
              <form onSubmit={handleAdminPasswordReset} className="form-stack">
                <div className="panel-card-header">
                  <h2 style={{ fontSize: 16 }}>Recuperar contraseña</h2>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setResetMode(false);
                      setAuthError(null);
                      setResetNotice(null);
                    }}
                  >
                    Volver a ingresar
                  </button>
                </div>
                <label className="field">
                  <span>Correo de operador</span>
                  <input
                    type="email"
                    placeholder="operador@pagoalert.pe"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </label>
                <button type="submit" className="btn btn-primary btn-full" disabled={authBusy}>
                  {authBusy ? 'Enviando...' : 'Enviar enlace de recuperación'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleFirebaseEmailLogin} className="form-stack">
                <label className="field">
                  <span>Correo de operador autorizado</span>
                  <input
                    type="email"
                    placeholder="operador@pagoalert.pe"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </label>

                <label className="field">
                  <span>Contraseña</span>
                  <div className="pa-input-wrap">
                    <input
                      type={showPass ? 'text' : 'password'}
                      placeholder="Tu contraseña"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="pa-input-eye"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Ocultar contraseña' : 'Ver contraseña'}
                    >
                      {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </label>

                <div style={{ textAlign: 'right' }}>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setResetMode(true);
                      setAuthError(null);
                      setResetNotice(null);
                    }}
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>

                <button type="submit" className="btn btn-primary btn-full" disabled={authBusy}>
                  {authBusy ? 'Verificando...' : 'Ingresar como Operador'}
                </button>

                <div className="pa-divider">o</div>

                <button
                  type="button"
                  className="btn btn-google btn-full"
                  onClick={() => void handleFirebaseGoogleLogin()}
                  disabled={authBusy}
                >
                  <GoogleGlyph />
                  Continuar con Google
                </button>
              </form>
            )
          ) : (
            <form onSubmit={handleKeySubmit} className="form-stack">
              <label className="field">
                <span>Clave maestra de operador</span>
                <input
                  type="password"
                  className="mono"
                  placeholder="Ingresa la clave admin"
                  value={adminKeyInput}
                  onChange={(e) => setAdminKeyInput(e.target.value)}
                  required
                  autoFocus
                />
              </label>
              <button type="submit" className="btn btn-primary btn-full" disabled={authBusy}>
                {authBusy ? 'Validando...' : 'Entrar a Consola'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar topbar-dark">
        <div className="brand">
          <img src="/pagoalert-mark.svg" alt="PagoAlert" className="brand-mark-img" />
          <div>
            <div className="brand-title">PagoAlert — Consola Operador</div>
            <div className="brand-sub">
              {auth.kind === 'bearer' && auth.email ? auth.email : 'Sesión con clave de operador'}
            </div>
          </div>
        </div>

        <div className="auth-bar">
          <button
            type="button"
            className="btn btn-sm btn-dark-ghost"
            onClick={() => void handleAdminLogout()}
          >
            <LogOut size={15} />
            Cerrar sesión
          </button>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Secciones de operador">
        <button
          type="button"
          className={`nav-tab ${activeTab === 'monitor' ? 'active' : ''}`}
          onClick={() => setActiveTab('monitor')}
        >
          Monitor de Locales
          <span className="nav-count">{overview.tenants.length}</span>
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'subscriptions' ? 'active' : ''}`}
          onClick={() => setActiveTab('subscriptions')}
        >
          Planes y Suscripciones
          {overview.summary.past_due_count + overview.summary.suspended_count > 0 && (
            <span className="nav-count">
              {overview.summary.past_due_count + overview.summary.suspended_count}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'regex' ? 'active' : ''}`}
          onClick={() => setActiveTab('regex')}
        >
          Editor / Probador Regex
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'audit' ? 'active' : ''}`}
          onClick={() => setActiveTab('audit')}
        >
          Logs de Auditoría
        </button>
      </nav>

      <main className="main-content">
        {globalError && (
          <div className="alert alert-error">
            <span>{globalError}</span>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => void handleAdminLogout()}
            >
              Volver a ingresar
            </button>
          </div>
        )}
        {toast && <div className="alert alert-success">{toast}</div>}

        {activeTab === 'monitor' && (
          <MonitorView
            summary={overview.summary}
            tenants={overview.tenants}
            loading={loadingOverview}
            autoRefresh={autoRefresh}
            onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
            onRefresh={() => void loadOverview()}
            onOpenCreateTenant={() => setCreateModalOpen(true)}
            onSelectSubscription={(t) => setSubModalTenant(t)}
          />
        )}

        {activeTab === 'subscriptions' && (
          <SubscriptionsView
            tenants={overview.tenants}
            onManageTenant={(t) => setSubModalTenant(t)}
            onQuickExtend30={(t) =>
              handleUpdateSubscription(t.id, {
                action: 'extend',
                days: 30,
                payment_ref: `MANUAL-${new Date().toISOString().slice(0, 10)}`,
                plan_code: 'pilot_bodega_19',
              })
            }
            onQuickToggleSuspend={(t) =>
              handleUpdateSubscription(t.id, {
                action: t.subscription_status === 'suspended' ? 'reactivate' : 'suspend',
                ...(t.subscription_status === 'suspended' ? { days: 7 } : {}),
              })
            }
          />
        )}

        {activeTab === 'regex' && (
          <RegexView
            version={regexVersion}
            rules={regexRules}
            loading={loadingRegex}
            onRefresh={() => void loadRegex()}
            onCreateRule={handleCreateRegexRule}
            onTestRegex={handleTestRegex}
          />
        )}

        {activeTab === 'audit' && (
          <AuditLogsView
            logs={auditLogs}
            total={auditTotal}
            tenants={overview.tenants}
            loading={loadingAudit}
            selectedTenantId={auditTenantId}
            selectedAction={auditAction}
            limit={auditLimit}
            offset={auditOffset}
            onChangeTenantId={(id) => {
              setAuditTenantId(id);
              setAuditOffset(0);
            }}
            onChangeAction={(act) => {
              setAuditAction(act);
              setAuditOffset(0);
            }}
            onChangePage={setAuditOffset}
            onRefresh={() => void loadAuditLogs()}
          />
        )}
      </main>

      <CreateTenantModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreate={handleCreateTenant}
      />

      <SubscriptionModal
        tenant={subModalTenant}
        onClose={() => setSubModalTenant(null)}
        onSubmit={handleUpdateSubscription}
      />
    </div>
  );
}
