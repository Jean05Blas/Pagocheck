import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  createRegexRule,
  createTenant,
  fetchAuditLogs,
  fetchOverview,
  fetchRegexRules,
  refreshAuthToken,
  testRegexRule,
  updateTenantSubscription,
  type AdminClientConfig,
} from './api/adminClient';
import { AuditLogsView } from './components/AuditLogsView';
import { CreateTenantModal } from './components/CreateTenantModal';
import { LoginView } from './components/LoginView';
import { MonitorView } from './components/MonitorView';
import { OwnerPortalView } from './components/OwnerPortalView';
import { RegexView } from './components/RegexView';
import { SubscriptionModal } from './components/SubscriptionModal';
import { SubscriptionsView } from './components/SubscriptionsView';
import { WorkerCajaView } from './components/WorkerCajaView';
import { DEMO_AUDIT_LOGS, DEMO_OVERVIEW, DEMO_REGEX_RULES } from './data/mockData';
import type {
  AdminTenantItem,
  AuditLogItem,
  CreateRegexRulePayload,
  CreateTenantPayload,
  OverviewResponse,
  OwnerWebLoginResponse,
  RegexRuleItem,
  TestRegexPayload,
  TestRegexResponse,
  UpdateSubscriptionPayload,
  WorkerPairResponse,
} from './types';

type AdminTabId = 'monitor' | 'subscriptions' | 'regex' | 'audit';

type PortalSession =
  | { mode: 'none' }
  | { mode: 'owner'; owner: OwnerWebLoginResponse; adminToken: string | null }
  | { mode: 'worker'; worker: WorkerPairResponse }
  | { mode: 'admin_key'; adminKey: string; demoMode: boolean };

const STORAGE_KEY_API = 'yape_portal_api_url';
const STORAGE_KEY_SESSION = 'yape_portal_session';

function getInitialApiUrl(): string {
  const saved = sessionStorage.getItem(STORAGE_KEY_API);
  if (saved !== null) return saved;
  const envUrl = import.meta.env.VITE_API_URL;
  return typeof envUrl === 'string' && envUrl.trim() ? envUrl.trim() : '';
}

function getInitialSession(): PortalSession {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY_SESSION);
    if (raw) {
      const parsed = JSON.parse(raw) as PortalSession;
      if (parsed && parsed.mode) return parsed;
    }
  } catch {
    // Ignore invalid session storage
  }
  const envKey = import.meta.env.VITE_DEFAULT_ADMIN_KEY;
  if (typeof envKey === 'string' && envKey.trim()) {
    return { mode: 'admin_key', adminKey: envKey.trim(), demoMode: false };
  }
  return { mode: 'none' };
}

function runLocalDemoRegexTest(payload: TestRegexPayload): TestRegexResponse {
  try {
    let flags = '';
    let source = payload.pattern;
    if (source.startsWith('(?i)')) {
      flags = 'i';
      source = source.slice(4);
    }
    source = source.replace(/\(\?P<([a-zA-Z0-9_]+)>/g, '(?<$1>');

    const regex = new RegExp(source, flags);
    const match = regex.exec(payload.text);
    if (!match) {
      return { matched: false };
    }
    const groups: Record<string, string | null> = {};
    match.forEach((val, idx) => {
      groups[String(idx)] = val ?? null;
    });
    if (match.groups) {
      for (const [k, v] of Object.entries(match.groups)) {
        groups[k] = v ?? null;
      }
    }

    const getGroupVal = (key?: number | string): string | null => {
      if (key === undefined || key === null) return null;
      if (typeof key === 'number') return match[key] ?? null;
      if (/^\d+$/.test(key)) return match[Number(key)] ?? null;
      return match.groups?.[key] ?? null;
    };

    const rawAmount = getGroupVal(payload.groups_map?.amount);
    const amountNum = rawAmount ? Number(rawAmount.replace(/,/g, '')) : NaN;
    const amountCents = Number.isFinite(amountNum) ? Math.round(amountNum * 100) : null;

    return {
      matched: true,
      amount_cents: amountCents,
      sender_name: getGroupVal(payload.groups_map?.sender)?.trim() ?? null,
      security_code: getGroupVal(payload.groups_map?.security_code)?.trim() ?? null,
      is_grouped_summary: /tienes\s+\d+\s+yapes/i.test(payload.text),
      groups,
    };
  } catch (err) {
    return {
      matched: false,
      error: err instanceof Error ? err.message : 'Regex inválida',
    };
  }
}

export function App() {
  const [apiUrl, setApiUrl] = useState<string>(getInitialApiUrl);
  const [session, setSession] = useState<PortalSession>(getInitialSession);
  const [logoutBanner, setLogoutBanner] = useState<string | null>(null);

  useEffect(() => {
    sessionStorage.setItem(STORAGE_KEY_API, apiUrl);
  }, [apiUrl]);

  useEffect(() => {
    if (session.mode === 'none') {
      sessionStorage.removeItem(STORAGE_KEY_SESSION);
    } else {
      sessionStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify(session));
    }
  }, [session]);

  const handleLogout = useCallback((reason?: string) => {
    setSession({ mode: 'none' });
    setLogoutBanner(reason ?? null);
  }, []);

  const handleRefreshOwner = useCallback(async (): Promise<string | null> => {
    if (session.mode !== 'owner') return null;
    try {
      const refreshed = await refreshAuthToken(apiUrl, session.owner.refresh_token);
      setSession((prev) =>
        prev.mode === 'owner'
          ? {
              ...prev,
              owner: {
                ...prev.owner,
                access_token: refreshed.access_token,
                refresh_token: refreshed.refresh_token,
              },
            }
          : prev,
      );
      return refreshed.access_token;
    } catch {
      return null;
    }
  }, [apiUrl, session]);

  const handleRefreshWorker = useCallback(async (): Promise<string | null> => {
    if (session.mode !== 'worker') return null;
    try {
      const refreshed = await refreshAuthToken(apiUrl, session.worker.refresh_token);
      setSession((prev) =>
        prev.mode === 'worker'
          ? {
              ...prev,
              worker: {
                ...prev.worker,
                access_token: refreshed.access_token,
                refresh_token: refreshed.refresh_token,
              },
            }
          : prev,
      );
      return refreshed.access_token;
    } catch {
      return null;
    }
  }, [apiUrl, session]);

  if (session.mode === 'none') {
    return (
      <>
        {logoutBanner && (
          <div className="top-banner-alert">
            <span>{logoutBanner}</span>
            <button type="button" className="btn-link" onClick={() => setLogoutBanner(null)}>
              Cerrar
            </button>
          </div>
        )}
        <LoginView
          apiUrl={apiUrl}
          onChangeApiUrl={setApiUrl}
          onOwnerLoggedIn={(res) => {
            setLogoutBanner(null);
            setSession({ mode: 'owner', owner: res, adminToken: null });
          }}
          onWorkerPaired={(res) => {
            setLogoutBanner(null);
            setSession({ mode: 'worker', worker: res });
          }}
          onAdminKeyLogin={(adminKey, demoMode) => {
            setLogoutBanner(null);
            setSession({ mode: 'admin_key', adminKey, demoMode });
          }}
        />
      </>
    );
  }

  if (session.mode === 'owner') {
    return (
      <OwnerPortalView
        apiUrl={apiUrl}
        session={session.owner}
        adminToken={session.adminToken}
        onAdminTokenUnlocked={(token) =>
          setSession((prev) =>
            prev.mode === 'owner' ? { ...prev, adminToken: token } : prev,
          )
        }
        onRefreshToken={handleRefreshOwner}
        onLogout={handleLogout}
      />
    );
  }

  if (session.mode === 'worker') {
    return (
      <WorkerCajaView
        apiUrl={apiUrl}
        session={session.worker}
        onRefreshToken={handleRefreshWorker}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <DirectAdminDashboard
      apiUrl={apiUrl}
      adminKey={session.adminKey}
      demoMode={session.demoMode}
      onUpdateAdminKey={(nextKey) =>
        setSession((prev) =>
          prev.mode === 'admin_key' ? { ...prev, adminKey: nextKey } : prev,
        )
      }
      onToggleDemoMode={() =>
        setSession((prev) =>
          prev.mode === 'admin_key' ? { ...prev, demoMode: !prev.demoMode } : prev,
        )
      }
      onLogout={() => handleLogout()}
    />
  );
}

interface DirectAdminDashboardProps {
  apiUrl: string;
  adminKey: string;
  demoMode: boolean;
  onUpdateAdminKey: (key: string) => void;
  onToggleDemoMode: () => void;
  onLogout: () => void;
}

function DirectAdminDashboard({
  apiUrl,
  adminKey,
  demoMode,
  onUpdateAdminKey,
  onToggleDemoMode,
  onLogout,
}: DirectAdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTabId>('monitor');
  const [draftKey, setDraftKey] = useState(adminKey);

  const [overview, setOverview] = useState<OverviewResponse>(() =>
    demoMode
      ? DEMO_OVERVIEW
      : {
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
        },
  );
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [regexVersion, setRegexVersion] = useState(() =>
    demoMode ? DEMO_REGEX_RULES.version : 0,
  );
  const [regexRules, setRegexRules] = useState<RegexRuleItem[]>(() =>
    demoMode ? DEMO_REGEX_RULES.rules : [],
  );
  const [loadingRegex, setLoadingRegex] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(() =>
    demoMode ? DEMO_AUDIT_LOGS.items : [],
  );
  const [auditTotal, setAuditTotal] = useState<number | undefined>(() =>
    demoMode ? DEMO_AUDIT_LOGS.total : undefined,
  );
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditTenantId, setAuditTenantId] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditOffset, setAuditOffset] = useState(0);
  const auditLimit = 30;

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [subModalTenant, setSubModalTenant] = useState<AdminTenantItem | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const clientConfig: AdminClientConfig = useMemo(
    () => ({ baseUrl: apiUrl, adminKey }),
    [apiUrl, adminKey],
  );

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const loadOverview = useCallback(async () => {
    if (demoMode) {
      setOverview((prev) => (prev.tenants.length > 0 ? prev : DEMO_OVERVIEW));
      setGlobalError(null);
      return;
    }
    setLoadingOverview(true);
    try {
      const data = await fetchOverview(clientConfig);
      setOverview(data);
      setGlobalError(null);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setGlobalError('Clave X-Admin-Key inválida o faltante.');
      } else {
        setGlobalError(err instanceof Error ? err.message : 'Error consultando /v1/admin/overview');
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [clientConfig, demoMode]);

  const loadRegex = useCallback(async () => {
    if (demoMode) {
      setRegexRules((prev) => (prev.length > 0 ? prev : DEMO_REGEX_RULES.rules));
      setRegexVersion((prev) => (prev > 0 ? prev : DEMO_REGEX_RULES.version));
      return;
    }
    setLoadingRegex(true);
    try {
      const data = await fetchRegexRules(clientConfig);
      setRegexVersion(data.version);
      setRegexRules(data.rules);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Error consultando /v1/admin/regex-rules');
    } finally {
      setLoadingRegex(false);
    }
  }, [clientConfig, demoMode]);

  const loadAuditLogs = useCallback(async () => {
    if (demoMode) {
      const filtered = DEMO_AUDIT_LOGS.items.filter((item) => {
        if (auditTenantId && item.tenant_id !== auditTenantId) return false;
        if (auditAction && !item.action.toLowerCase().includes(auditAction.toLowerCase())) {
          return false;
        }
        return true;
      });
      setAuditLogs(filtered.slice(auditOffset, auditOffset + auditLimit));
      setAuditTotal(filtered.length);
      return;
    }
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
      setGlobalError(err instanceof Error ? err.message : 'Error consultando /v1/admin/audit-logs');
    } finally {
      setLoadingAudit(false);
    }
  }, [clientConfig, demoMode, auditTenantId, auditAction, auditOffset]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (activeTab === 'regex') void loadRegex();
    if (activeTab === 'audit') void loadAuditLogs();
  }, [activeTab, loadRegex, loadAuditLogs]);

  useEffect(() => {
    if (!autoRefresh || demoMode || activeTab !== 'monitor') return;
    const id = window.setInterval(() => void loadOverview(), 15_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, demoMode, activeTab, loadOverview]);

  const handleCreateTenant = async (payload: CreateTenantPayload) => {
    if (demoMode) {
      const created: AdminTenantItem = {
        id: crypto.randomUUID(),
        business_name: payload.business_name,
        owner_phone: payload.owner_phone,
        doc_number: payload.doc_number,
        subscription_status: 'onboarding',
        trial_ends_at: null,
        period_end: null,
        heartbeat: {
          status: 'offline',
          nls_connected: null,
          battery_pct: null,
          network_type: null,
          last_seen_at: null,
        },
        last_payment: null,
      };
      setOverview((prev) => ({
        summary: {
          ...prev.summary,
          total_tenants: prev.summary.total_tenants + 1,
          offline_count: prev.summary.offline_count + 1,
        },
        tenants: [created, ...prev.tenants],
      }));
      showToast(`Negocio "${payload.business_name}" creado (Demo).`);
      return;
    }

    await createTenant(clientConfig, payload);
    showToast(`Negocio "${payload.business_name}" creado correctamente.`);
    await loadOverview();
  };

  const handleUpdateSubscription = async (
    tenantId: string,
    payload: UpdateSubscriptionPayload,
  ) => {
    if (demoMode) {
      setOverview((prev) => ({
        ...prev,
        tenants: prev.tenants.map((t) => {
          if (t.id !== tenantId) return t;
          const nextStatus =
            payload.action === 'suspend'
              ? 'suspended'
              : payload.action === 'reactivate' ||
                  payload.action === 'activate' ||
                  payload.action === 'extend'
                ? 'active'
                : t.subscription_status;
          const base = t.period_end || t.trial_ends_at;
          const baseMs = base ? Math.max(Date.now(), new Date(base).getTime()) : Date.now();
          const nextEnd =
            payload.action === 'suspend'
              ? t.period_end
              : new Date(baseMs + (payload.days ?? 30) * 86_400_000).toISOString();
          return {
            ...t,
            subscription_status: nextStatus,
            period_end: nextEnd,
          };
        }),
      }));
      showToast('Suscripción actualizada (Demo).');
      return;
    }

    await updateTenantSubscription(clientConfig, tenantId, payload);
    showToast('Suscripción actualizada y registrada en auditoría.');
    await loadOverview();
  };

  const handleCreateRegexRule = async (payload: CreateRegexRulePayload) => {
    if (demoMode) {
      const nextVersion = regexVersion + 1;
      const newRule: RegexRuleItem = {
        id: `rule-demo-${Date.now()}`,
        version: nextVersion,
        provider: payload.provider,
        package_name: payload.package_name,
        pattern: payload.pattern,
        groups_map: payload.groups_map,
        priority: payload.priority,
        is_active: payload.is_active ?? true,
      };
      setRegexVersion(nextVersion);
      setRegexRules((prev) => [newRule, ...prev]);
      showToast(`Regla v${nextVersion} publicada (Demo).`);
      return;
    }

    await createRegexRule(clientConfig, payload);
    showToast('Nueva regla Regex publicada.');
    await loadRegex();
  };

  const handleTestRegex = async (payload: TestRegexPayload): Promise<TestRegexResponse> => {
    if (demoMode) {
      return runLocalDemoRegexTest(payload);
    }
    return testRegexRule(clientConfig, payload);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">Y/P</div>
          <div>
            <div className="brand-title">Yape &amp; Plin Voz — Operador Admin</div>
            <div className="brand-sub">Piloto 15 Locales · Control en Vivo, Cobros y Regex</div>
          </div>
        </div>

        <div className="auth-bar">
          <input
            type="password"
            className="auth-input mono"
            placeholder="X-Admin-Key"
            value={draftKey}
            onChange={(e) => setDraftKey(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onUpdateAdminKey(draftKey)}
          >
            Aplicar Key
          </button>
          <button
            type="button"
            className={`btn btn-sm btn-dark-ghost ${demoMode ? 'active' : ''}`}
            onClick={onToggleDemoMode}
          >
            {demoMode ? 'Demo Local: ON' : 'Demo Local'}
          </button>
          <button type="button" className="btn btn-sm btn-secondary" onClick={onLogout}>
            Cambiar Rol
          </button>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Secciones del panel">
        <button
          type="button"
          className={`nav-tab ${activeTab === 'monitor' ? 'active' : ''}`}
          onClick={() => setActiveTab('monitor')}
        >
          Monitor en Vivo
          <span className="nav-count">{overview.tenants.length}</span>
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'subscriptions' ? 'active' : ''}`}
          onClick={() => setActiveTab('subscriptions')}
        >
          Suscripciones (Yape/Plin)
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
          Regex Remotas
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'audit' ? 'active' : ''}`}
          onClick={() => setActiveTab('audit')}
        >
          Auditoría y Logs
        </button>
      </nav>

      <main className="main-content">
        {demoMode && (
          <div className="alert alert-info">
            <span>
              <strong>Modo Demo Local activo:</strong> viendo datos de ejemplo en memoria.
            </span>
            <button type="button" className="btn btn-sm btn-secondary" onClick={onToggleDemoMode}>
              Volver a API Real
            </button>
          </div>
        )}

        {globalError && !demoMode && (
          <div className="alert alert-error">
            <strong>Error de conexión / autorización:</strong> {globalError}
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

export default App;
