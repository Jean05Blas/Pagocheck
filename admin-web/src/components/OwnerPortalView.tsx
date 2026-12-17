import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ApiError,
  createPairingCode,
  createRegexRule,
  createTenant,
  fetchAuditLogs,
  fetchDevices,
  fetchOverview,
  fetchOwnerSummary,
  fetchRegexRules,
  fetchTenantSettings,
  patchTenantSettings,
  revokeDevice,
  testRegexRule,
  unlockAdminAccess,
  updateTenantSubscription,
  type AdminClientConfig,
} from '../api/adminClient';
import { useRealtimeSocket } from '../hooks/useRealtimeSocket';
import type {
  AdminTenantItem,
  AuditLogItem,
  CreateRegexRulePayload,
  CreateTenantPayload,
  DeviceItem,
  OverviewResponse,
  OwnerPaymentItem,
  OwnerSummaryResponse,
  OwnerWebLoginResponse,
  PairingCodeResponse,
  RealtimeMessage,
  RegexRuleItem,
  TenantSettings,
  TestRegexPayload,
  TestRegexResponse,
  UpdateSubscriptionPayload,
} from '../types';
import {
  formatDateLima,
  formatMoneyCents,
  formatProviderLabel,
  formatRelativeTime,
  SUBSCRIPTION_LABELS,
} from '../utils/format';
import { AdminUnlockModal } from './AdminUnlockModal';
import { AuditLogsView } from './AuditLogsView';
import { CreateTenantModal } from './CreateTenantModal';
import { MonitorView } from './MonitorView';
import { PinPromptModal } from './PinPromptModal';
import { RegexView } from './RegexView';
import { SubscriptionModal } from './SubscriptionModal';
import { SubscriptionsView } from './SubscriptionsView';

type OwnerTabId =
  | 'summary'
  | 'devices'
  | 'settings'
  | 'admin_monitor'
  | 'admin_subs'
  | 'admin_regex'
  | 'admin_audit';

interface OwnerPortalViewProps {
  apiUrl: string;
  session: OwnerWebLoginResponse;
  adminToken: string | null;
  onAdminTokenUnlocked: (token: string) => void;
  onRefreshToken: () => Promise<string | null>;
  onLogout: (reason?: string) => void;
}

const DEFAULT_SETTINGS: TenantSettings = {
  active_hours: {
    enabled: false,
    days: [1, 2, 3, 4, 5, 6, 7],
    start_hhmm: '07:00',
    end_hhmm: '22:00',
  },
  show_security_code: false,
  quick_pause_until: null,
};

const DAY_LABELS: Array<{ day: number; short: string }> = [
  { day: 1, short: 'Lun' },
  { day: 2, short: 'Mar' },
  { day: 3, short: 'Mié' },
  { day: 4, short: 'Jue' },
  { day: 5, short: 'Vie' },
  { day: 6, short: 'Sáb' },
  { day: 7, short: 'Dom' },
];

export function OwnerPortalView({
  apiUrl,
  session,
  adminToken,
  onAdminTokenUnlocked,
  onRefreshToken,
  onLogout,
}: OwnerPortalViewProps) {
  const [activeTab, setActiveTab] = useState<OwnerTabId>('summary');
  const [hideAmounts, setHideAmounts] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Owner Summary & Live Payments
  const [summary, setSummary] = useState<OwnerSummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const seenPaymentIdsRef = useRef<Set<string>>(new Set());

  // Devices & Pairing
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [pairingResult, setPairingResult] = useState<PairingCodeResponse | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Settings
  const [settings, setSettings] = useState<TenantSettings>(session.settings ?? DEFAULT_SETTINGS);

  // PIN Prompt Modal state
  const [pinModal, setPinModal] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    action: ((pin: string) => Promise<void>) | null;
  }>({
    open: false,
    title: '',
    description: '',
    confirmLabel: 'Confirmar',
    action: null,
  });

  // Admin unlock & integrated Admin state
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const hasAdminAccess = Boolean(session.is_superadmin || adminToken);
  const adminBearer = adminToken || (session.is_superadmin ? session.access_token : '');
  const adminClientConfig: AdminClientConfig = useMemo(
    () => ({ baseUrl: apiUrl, bearerToken: adminBearer }),
    [apiUrl, adminBearer],
  );

  const [adminOverview, setAdminOverview] = useState<OverviewResponse>({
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
  const [loadingAdminOverview, setLoadingAdminOverview] = useState(false);
  const [autoRefreshAdmin, setAutoRefreshAdmin] = useState(true);
  const [createTenantOpen, setCreateTenantOpen] = useState(false);
  const [subModalTenant, setSubModalTenant] = useState<AdminTenantItem | null>(null);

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

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const handleAuthError = useCallback(
    async (err: unknown): Promise<boolean> => {
      if (err instanceof ApiError && err.status === 401) {
        const next = await onRefreshToken();
        if (!next) {
          onLogout('Tu sesión expiró. Ingresa nuevamente.');
          return true;
        }
        return false;
      }
      return false;
    },
    [onRefreshToken, onLogout],
  );

  const loadSummary = useCallback(async () => {
    setLoadingSummary(true);
    try {
      const data = await fetchOwnerSummary(apiUrl, session.access_token);
      for (const p of data.recent_payments) {
        seenPaymentIdsRef.current.add(p.id);
      }
      setSummary(data);
      if (data.settings) setSettings(data.settings);
      setErrorBanner(null);
    } catch (err) {
      if (await handleAuthError(err)) return;
      setErrorBanner(err instanceof Error ? err.message : 'Error cargando resumen del dueño');
    } finally {
      setLoadingSummary(false);
    }
  }, [apiUrl, session.access_token, handleAuthError]);

  const loadDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const data = await fetchDevices(apiUrl, session.access_token);
      setDevices(data.devices);
    } catch (err) {
      if (await handleAuthError(err)) return;
      setErrorBanner(err instanceof Error ? err.message : 'Error cargando dispositivos');
    } finally {
      setLoadingDevices(false);
    }
  }, [apiUrl, session.access_token, handleAuthError]);

  const loadSettings = useCallback(async () => {
    try {
      const data = await fetchTenantSettings(apiUrl, session.access_token);
      if (data.settings) setSettings(data.settings);
    } catch {
      // Summary/web-login already provides settings as primary source
    }
  }, [apiUrl, session.access_token]);

  useEffect(() => {
    void loadSummary();
    void loadSettings();
  }, [loadSummary, loadSettings]);

  useEffect(() => {
    if (activeTab === 'devices') void loadDevices();
  }, [activeTab, loadDevices]);

  // Render QR image whenever pairingResult updates
  useEffect(() => {
    if (!pairingResult?.qr_payload) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(pairingResult.qr_payload, {
      width: 210,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [pairingResult]);

  // Live WS for Owner Portal
  const handleWsMessage = useCallback((msg: RealtimeMessage) => {
    if (msg.type === 'payment.new' || msg.type === 'payment.grouped_summary') {
      const d = msg.data;
      const id = String(d.id || msg.event_id || Date.now());
      if (seenPaymentIdsRef.current.has(id)) return;
      seenPaymentIdsRef.current.add(id);

      const amountCents = Number(d.amount_cents || 0);
      const isGrouped = Boolean(d.is_grouped_summary ?? msg.type === 'payment.grouped_summary');
      const incoming: OwnerPaymentItem = {
        id,
        provider: String(d.provider || 'yape'),
        amount_cents: amountCents,
        currency: String(d.currency || 'PEN'),
        sender_name: String(d.sender_name || 'Cliente'),
        security_code:
          typeof d.security_code === 'string' && d.security_code ? d.security_code : null,
        occurred_at_ms: Number(d.occurred_at_ms || msg.emitted_at || Date.now()),
        status: 'confirmed',
        is_grouped_summary: isGrouped,
      };

      setSummary((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          today_cents: isGrouped ? prev.today_cents : prev.today_cents + amountCents,
          last_7_days_cents: isGrouped
            ? prev.last_7_days_cents
            : prev.last_7_days_cents + amountCents,
          recent_payments: [incoming, ...prev.recent_payments].slice(0, 30),
        };
      });
    } else if (msg.type === 'subscription.status') {
      const nextStatus = msg.data.status as OwnerSummaryResponse['subscription_status'] | undefined;
      if (nextStatus) {
        setSummary((prev) => (prev ? { ...prev, subscription_status: nextStatus } : prev));
      }
    }
  }, []);

  const wsStatus = useRealtimeSocket({
    baseUrl: apiUrl,
    token: session.access_token,
    enabled: true,
    onMessage: handleWsMessage,
  });

  // --- Integrated Admin loaders ---
  const loadAdminOverview = useCallback(async () => {
    if (!hasAdminAccess) return;
    setLoadingAdminOverview(true);
    try {
      const data = await fetchOverview(adminClientConfig);
      setAdminOverview(data);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error cargando Monitor Admin');
    } finally {
      setLoadingAdminOverview(false);
    }
  }, [hasAdminAccess, adminClientConfig]);

  const loadAdminRegex = useCallback(async () => {
    if (!hasAdminAccess) return;
    setLoadingRegex(true);
    try {
      const data = await fetchRegexRules(adminClientConfig);
      setRegexVersion(data.version);
      setRegexRules(data.rules);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error cargando Regex');
    } finally {
      setLoadingRegex(false);
    }
  }, [hasAdminAccess, adminClientConfig]);

  const loadAdminAudit = useCallback(async () => {
    if (!hasAdminAccess) return;
    setLoadingAudit(true);
    try {
      const data = await fetchAuditLogs(adminClientConfig, {
        tenant_id: auditTenantId || undefined,
        action: auditAction || undefined,
        limit: auditLimit,
        offset: auditOffset,
      });
      setAuditLogs(data.items);
      setAuditTotal(data.total);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Error cargando Auditoría');
    } finally {
      setLoadingAudit(false);
    }
  }, [hasAdminAccess, adminClientConfig, auditTenantId, auditAction, auditOffset]);

  useEffect(() => {
    if (!hasAdminAccess) return;
    if (activeTab === 'admin_monitor' || activeTab === 'admin_subs') void loadAdminOverview();
    if (activeTab === 'admin_regex') void loadAdminRegex();
    if (activeTab === 'admin_audit') {
      if (adminOverview.tenants.length === 0) void loadAdminOverview();
      void loadAdminAudit();
    }
  }, [
    hasAdminAccess,
    activeTab,
    loadAdminOverview,
    loadAdminRegex,
    loadAdminAudit,
    adminOverview.tenants.length,
  ]);

  useEffect(() => {
    if (!hasAdminAccess || !autoRefreshAdmin || activeTab !== 'admin_monitor') return;
    const id = window.setInterval(() => void loadAdminOverview(), 15_000);
    return () => window.clearInterval(id);
  }, [hasAdminAccess, autoRefreshAdmin, activeTab, loadAdminOverview]);

  // --- Owner actions requiring PIN ---
  const askPinFor = (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    action: (pin: string) => Promise<void>;
  }) => {
    setPinModal({ open: true, ...opts });
  };

  const handleUnlockAdmin = async (key: string) => {
    const res = await unlockAdminAccess(apiUrl, session.access_token, key);
    if (res.admin_authorized && res.admin_token) {
      onAdminTokenUnlocked(res.admin_token);
      setActiveTab('admin_monitor');
      showToast('Modo Admin / Operador desbloqueado.');
    }
  };

  const handleCreateTenantAdmin = async (payload: CreateTenantPayload) => {
    await createTenant(adminClientConfig, payload);
    showToast(`Negocio "${payload.business_name}" creado.`);
    await loadAdminOverview();
  };

  const handleUpdateSubscriptionAdmin = async (
    tenantId: string,
    payload: UpdateSubscriptionPayload,
  ) => {
    await updateTenantSubscription(adminClientConfig, tenantId, payload);
    showToast('Suscripción actualizada.');
    await loadAdminOverview();
  };

  const handleCreateRegexAdmin = async (payload: CreateRegexRulePayload) => {
    await createRegexRule(adminClientConfig, payload);
    showToast('Regla Regex publicada.');
    await loadAdminRegex();
  };

  const handleTestRegexAdmin = async (payload: TestRegexPayload): Promise<TestRegexResponse> => {
    return testRegexRule(adminClientConfig, payload);
  };

  const quickPauseActive = Boolean(
    settings.quick_pause_until && new Date(settings.quick_pause_until).getTime() > Date.now(),
  );

  const subStatus = summary?.subscription_status ?? 'onboarding';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">Y/P</div>
          <div>
            <div className="brand-title">
              {session.business_name} — Portal Dueño
            </div>
            <div className="brand-sub">
              Suscripción: {SUBSCRIPTION_LABELS[subStatus]} · WS:{' '}
              {wsStatus === 'connected'
                ? '🟢 En vivo'
                : wsStatus === 'reconnecting' || wsStatus === 'connecting'
                  ? '🟡 Conectando'
                  : '🔴 Offline'}
            </div>
          </div>
        </div>

        <div className="auth-bar">
          {hasAdminAccess ? (
            <span className="badge badge-sub-trial">Modo Admin Activo</span>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-dark-ghost"
              onClick={() => setUnlockModalOpen(true)}
            >
              🔓 Modo Admin / Operador
            </button>
          )}
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => onLogout()}>
            Cerrar sesión
          </button>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Menú del dueño">
        <button
          type="button"
          className={`nav-tab ${activeTab === 'summary' ? 'active' : ''}`}
          onClick={() => setActiveTab('summary')}
        >
          Resumen y Cobros
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'devices' ? 'active' : ''}`}
          onClick={() => setActiveTab('devices')}
        >
          Cajas y Trabajadores
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          Configuración
        </button>

        {hasAdminAccess && (
          <>
            <span className="nav-divider" />
            <button
              type="button"
              className={`nav-tab ${activeTab === 'admin_monitor' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin_monitor')}
            >
              Admin: Monitor
              {adminOverview.tenants.length > 0 && (
                <span className="nav-count">{adminOverview.tenants.length}</span>
              )}
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'admin_subs' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin_subs')}
            >
              Admin: Suscripciones
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'admin_regex' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin_regex')}
            >
              Admin: Regex
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'admin_audit' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin_audit')}
            >
              Admin: Auditoría
            </button>
          </>
        )}
      </nav>

      <main className="main-content">
        {errorBanner && <div className="alert alert-error">{errorBanner}</div>}
        {toast && <div className="alert alert-success">{toast}</div>}

        {activeTab === 'summary' && (
          <section className="page-section">
            <div className="section-header">
              <div>
                <h1>Resumen Financiero y Cobros en Vivo</h1>
                <p className="muted">
                  Estado de suscripción:{' '}
                  <span className={`badge badge-sub-${subStatus}`}>
                    {SUBSCRIPTION_LABELS[subStatus]}
                  </span>
                  {summary?.trial_ends_at && ` · Vence ${formatDateLima(summary.trial_ends_at)}`}
                </p>
              </div>
              <div className="header-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setHideAmounts((v) => !v)}
                >
                  {hideAmounts ? '👁 Mostrar cifras' : '🙈 Ocultar cifras'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void loadSummary()}
                  disabled={loadingSummary}
                >
                  {loadingSummary ? 'Cargando...' : '↻ Refrescar'}
                </button>
              </div>
            </div>

            {quickPauseActive && (
              <div className="alert alert-info">
                <span>
                  <strong>Modo personal / pausa rápida activo</strong> hasta{' '}
                  {formatDateLima(settings.quick_pause_until)} — los cobros entrantes no suenan en
                  las cajas.
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    askPinFor({
                      title: 'Reanudar retransmisión a cajas',
                      description: 'Confirma tu PIN para desactivar la pausa rápida.',
                      confirmLabel: 'Reanudar ahora',
                      action: async (pin) => {
                        const res = await patchTenantSettings(apiUrl, session.access_token, {
                          pin,
                          quick_pause_until: null,
                        });
                        setSettings(res.settings);
                        showToast('Retransmisión a cajas reanudada.');
                      },
                    })
                  }
                >
                  Reanudar ahora
                </button>
              </div>
            )}

            <div className="kpi-grid">
              <div className="kpi-card kpi-green">
                <span className="kpi-label">Cobrado Hoy</span>
                <strong className="kpi-value">
                  {hideAmounts
                    ? 'S/ •••••'
                    : formatMoneyCents(summary?.today_cents ?? 0)}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Cobrado Ayer</span>
                <strong className="kpi-value">
                  {hideAmounts
                    ? 'S/ •••••'
                    : formatMoneyCents(summary?.yesterday_cents ?? 0)}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Últimos 7 Días</span>
                <strong className="kpi-value">
                  {hideAmounts
                    ? 'S/ •••••'
                    : formatMoneyCents(summary?.last_7_days_cents ?? 0)}
                </strong>
              </div>
            </div>

            <div className="panel-card">
              <div className="panel-card-header">
                <h2>Últimos Cobros Recibidos ({summary?.recent_payments.length ?? 0})</h2>
                <span className="muted">
                  Código de seguridad (3 dígitos) solo visible en pantalla si está activado
                </span>
              </div>

              <div className="table-wrap" style={{ boxShadow: 'none' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Monto</th>
                      <th>App</th>
                      <th>Pagador</th>
                      <th>Cód. Seguridad</th>
                      <th>Estado</th>
                      <th>Hace</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(summary?.recent_payments ?? []).map((p) => (
                      <tr key={p.id}>
                        <td className="fw-bold">
                          {hideAmounts ? 'S/ •••' : formatMoneyCents(p.amount_cents, p.currency)}
                        </td>
                        <td>
                          <span className="pill-provider">{formatProviderLabel(p.provider)}</span>
                        </td>
                        <td>{p.sender_name}</td>
                        <td className="mono">
                          {p.security_code ? (
                            <span className="sec-code-badge">{p.security_code}</span>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              p.status === 'confirmed'
                                ? 'badge-sub-active'
                                : 'badge-sub-suspended'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="muted">{formatRelativeTime(p.occurred_at_ms)}</td>
                      </tr>
                    ))}
                    {(!summary || summary.recent_payments.length === 0) && (
                      <tr>
                        <td colSpan={6} className="text-center muted">
                          Aún no hay cobros registrados en este negocio.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {activeTab === 'devices' && (
          <section className="page-section">
            <div className="section-header">
              <div>
                <h1>Cajas y Dispositivos Vinculados</h1>
                <p className="muted">
                  Genera códigos QR o de 6 dígitos (válidos por 5 min) para conectar celulares de trabajadores o vistas web de caja.
                </p>
              </div>
              <div className="header-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void loadDevices()}
                  disabled={loadingDevices}
                >
                  ↻ Refrescar
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    askPinFor({
                      title: 'Generar Código / QR de Vinculación',
                      description: 'Ingresa tu PIN de 4 dígitos para generar un código temporal (1 uso, 5 min).',
                      confirmLabel: 'Generar Código',
                      action: async (pin) => {
                        const res = await createPairingCode(apiUrl, session.access_token, pin);
                        setPairingResult(res);
                        showToast(`Código ${res.code} generado.`);
                      },
                    })
                  }
                >
                  + Generar Código / QR
                </button>
              </div>
            </div>

            {pairingResult && (
              <div className="panel-card pairing-card">
                <div className="pairing-grid">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt={`QR vinculación ${pairingResult.code}`}
                      className="qr-image"
                    />
                  )}
                  <div className="form-stack">
                    <span className="info-label">Código de vinculación (1 uso · 5 minutos)</span>
                    <div className="pairing-code-big mono">{pairingResult.code}</div>
                    <p className="muted">
                      Escanea el QR desde la app Android (&quot;Soy trabajador&quot;) o ingresa el
                      código en &quot;Vista Caja&quot;.
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Dispositivo / Caja</th>
                    <th>Rol</th>
                    <th>Estado</th>
                    <th>Última actividad</th>
                    <th className="text-right">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <div className="cell-main">{d.device_name}</div>
                        <div className="cell-sub mono">{d.id.slice(0, 12)}…</div>
                      </td>
                      <td>
                        <span className="badge badge-neutral">
                          {d.role === 'owner_listener' ? 'Dueño (Listener)' : 'Trabajador / Caja'}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            d.is_revoked ? 'badge-sub-suspended' : 'badge-sub-active'
                          }`}
                        >
                          {d.is_revoked ? 'Revocado' : 'Activo'}
                        </span>
                      </td>
                      <td className="muted">{formatRelativeTime(d.last_seen_at)}</td>
                      <td className="text-right">
                        {!d.is_revoked && d.role === 'worker_speaker' ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger-outline"
                            onClick={() =>
                              askPinFor({
                                title: `Revocar "${d.device_name}"`,
                                description:
                                  'Desconectará inmediatamente esta caja/trabajador del WebSocket y bloqueará su acceso.',
                                confirmLabel: 'Revocar acceso',
                                danger: true,
                                action: async (pin) => {
                                  await revokeDevice(apiUrl, session.access_token, d.id, pin);
                                  showToast(`Dispositivo "${d.device_name}" revocado.`);
                                  await loadDevices();
                                },
                              })
                            }
                          >
                            Revocar
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {devices.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center muted">
                        No hay dispositivos registrados todavía.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {activeTab === 'settings' && (
          <section className="page-section">
            <div className="section-header">
              <div>
                <h1>Configuración del Negocio</h1>
                <p className="muted">
                  Controla la pausa rápida, visibilidad del código de seguridad y horarios comerciales.
                </p>
              </div>
            </div>

            <div className="panel-card">
              <h2>Pausa Rápida (&quot;Modo Personal 1 hora&quot;)</h2>
              <p className="muted">
                Si vas a recibir pagos personales en tu Yape/Plin y no quieres que suenen en las cajas del local, activa una pausa temporal de 1 hora.
              </p>
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString();
                    askPinFor({
                      title: 'Activar Pausa Rápida (1 hora)',
                      description: 'Los pagos seguirán guardándose en tu historial, pero no sonarán en las cajas durante 60 min.',
                      confirmLabel: 'Pausar 1 hora',
                      action: async (pin) => {
                        const res = await patchTenantSettings(apiUrl, session.access_token, {
                          pin,
                          quick_pause_until: until,
                        });
                        setSettings(res.settings);
                        showToast('Pausa rápida de 1 hora activada.');
                      },
                    });
                  }}
                >
                  ⏸ Pausar 1 hora
                </button>
                {quickPauseActive && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      askPinFor({
                        title: 'Reanudar retransmisión',
                        description: 'Desactiva la pausa rápida inmediatamente.',
                        confirmLabel: 'Reanudar',
                        action: async (pin) => {
                          const res = await patchTenantSettings(apiUrl, session.access_token, {
                            pin,
                            quick_pause_until: null,
                          });
                          setSettings(res.settings);
                          showToast('Pausa rápida desactivada.');
                        },
                      })
                    }
                  >
                    ▶ Reanudar ahora
                  </button>
                )}
              </div>
            </div>

            <div className="panel-card">
              <h2>Privacidad y Horarios Activos</h2>
              <div className="form-stack">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={settings.show_security_code}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, show_security_code: e.target.checked }))
                    }
                  />
                  <span>
                    Mostrar código de seguridad de Yape (3 dígitos) en pantalla de cajas (efímero 30 min;{' '}
                    <strong>NUNCA se lee en voz alta por TTS</strong>)
                  </span>
                </label>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={settings.active_hours.enabled}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        active_hours: { ...prev.active_hours, enabled: e.target.checked },
                      }))
                    }
                  />
                  <span>Activar filtro por horario comercial (America/Lima)</span>
                </label>

                {settings.active_hours.enabled && (
                  <>
                    <div className="chip-row">
                      {DAY_LABELS.map((d) => {
                        const active = settings.active_hours.days.includes(d.day);
                        return (
                          <button
                            key={d.day}
                            type="button"
                            className={`chip ${active ? 'chip-active' : ''}`}
                            onClick={() =>
                              setSettings((prev) => {
                                const exists = prev.active_hours.days.includes(d.day);
                                const nextDays = exists
                                  ? prev.active_hours.days.filter((x) => x !== d.day)
                                  : [...prev.active_hours.days, d.day].sort((a, b) => a - b);
                                return {
                                  ...prev,
                                  active_hours: {
                                    ...prev.active_hours,
                                    days: nextDays.length > 0 ? nextDays : [d.day],
                                  },
                                };
                              })
                            }
                          >
                            {d.short}
                          </button>
                        );
                      })}
                    </div>

                    <div className="form-grid-2" style={{ maxWidth: 380 }}>
                      <label className="field">
                        <span>Inicio</span>
                        <input
                          type="text"
                          className="mono"
                          placeholder="07:00"
                          value={settings.active_hours.start_hhmm}
                          onChange={(e) =>
                            setSettings((prev) => ({
                              ...prev,
                              active_hours: { ...prev.active_hours, start_hhmm: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Fin</span>
                        <input
                          type="text"
                          className="mono"
                          placeholder="22:00"
                          value={settings.active_hours.end_hhmm}
                          onChange={(e) =>
                            setSettings((prev) => ({
                              ...prev,
                              active_hours: { ...prev.active_hours, end_hhmm: e.target.value },
                            }))
                          }
                        />
                      </label>
                    </div>
                  </>
                )}

                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      askPinFor({
                        title: 'Guardar Configuración',
                        description: 'Confirma tu PIN de 4 dígitos para aplicar los cambios.',
                        confirmLabel: 'Guardar cambios',
                        action: async (pin) => {
                          const res = await patchTenantSettings(apiUrl, session.access_token, {
                            pin,
                            active_hours: settings.active_hours,
                            show_security_code: settings.show_security_code,
                          });
                          setSettings(res.settings);
                          showToast('Configuración guardada.');
                        },
                      })
                    }
                  >
                    Guardar Configuración
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Integrated Admin Module inside Owner Portal */}
        {hasAdminAccess && activeTab === 'admin_monitor' && (
          <MonitorView
            summary={adminOverview.summary}
            tenants={adminOverview.tenants}
            loading={loadingAdminOverview}
            autoRefresh={autoRefreshAdmin}
            onToggleAutoRefresh={() => setAutoRefreshAdmin((v) => !v)}
            onRefresh={() => void loadAdminOverview()}
            onOpenCreateTenant={() => setCreateTenantOpen(true)}
            onSelectSubscription={(t) => setSubModalTenant(t)}
          />
        )}

        {hasAdminAccess && activeTab === 'admin_subs' && (
          <SubscriptionsView
            tenants={adminOverview.tenants}
            onManageTenant={(t) => setSubModalTenant(t)}
            onQuickExtend30={(t) =>
              handleUpdateSubscriptionAdmin(t.id, {
                action: 'extend',
                days: 30,
                payment_ref: `MANUAL-${new Date().toISOString().slice(0, 10)}`,
                plan_code: 'pilot_bodega_19',
              })
            }
            onQuickToggleSuspend={(t) =>
              handleUpdateSubscriptionAdmin(t.id, {
                action: t.subscription_status === 'suspended' ? 'reactivate' : 'suspend',
                ...(t.subscription_status === 'suspended' ? { days: 7 } : {}),
              })
            }
          />
        )}

        {hasAdminAccess && activeTab === 'admin_regex' && (
          <RegexView
            version={regexVersion}
            rules={regexRules}
            loading={loadingRegex}
            onRefresh={() => void loadAdminRegex()}
            onCreateRule={handleCreateRegexAdmin}
            onTestRegex={handleTestRegexAdmin}
          />
        )}

        {hasAdminAccess && activeTab === 'admin_audit' && (
          <AuditLogsView
            logs={auditLogs}
            total={auditTotal}
            tenants={adminOverview.tenants}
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
            onRefresh={() => void loadAdminAudit()}
          />
        )}
      </main>

      <PinPromptModal
        open={pinModal.open}
        title={pinModal.title}
        description={pinModal.description}
        confirmLabel={pinModal.confirmLabel}
        danger={pinModal.danger}
        onClose={() => setPinModal((prev) => ({ ...prev, open: false }))}
        onConfirm={async (pin) => {
          if (pinModal.action) await pinModal.action(pin);
        }}
      />

      <AdminUnlockModal
        open={unlockModalOpen}
        onClose={() => setUnlockModalOpen(false)}
        onUnlock={handleUnlockAdmin}
      />

      <CreateTenantModal
        open={createTenantOpen}
        onClose={() => setCreateTenantOpen(false)}
        onCreate={handleCreateTenantAdmin}
      />

      <SubscriptionModal
        tenant={subModalTenant}
        onClose={() => setSubModalTenant(null)}
        onSubmit={handleUpdateSubscriptionAdmin}
      />
    </div>
  );
}
