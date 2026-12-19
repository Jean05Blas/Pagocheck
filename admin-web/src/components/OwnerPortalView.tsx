import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  Battery,
  Bluetooth,
  Check,
  Clock,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Inbox,
  LogOut,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import {
  ApiError,
  createPairingCode,
  fetchDevices,
  fetchOwnerSummary,
  fetchTenantSettings,
  patchDeviceControl,
  patchTenantSettings,
  revokeDevice,
} from '../api/adminClient';
import { useRealtimeSocket } from '../hooks/useRealtimeSocket';
import type {
  DeviceItem,
  OwnerPaymentItem,
  OwnerSessionResponse,
  OwnerSummaryResponse,
  PairingCodeResponse,
  PatchDevicePayload,
  RealtimeMessage,
  TenantSettings,
} from '../types';
import {
  formatCountdownMmSs,
  formatDateLima,
  formatMoneyCents,
  formatProviderLabel,
  formatRelativeTime,
  getProviderPillClass,
  getWorkerVisualState,
  isDeviceCurrentlyMuted,
  isDeviceCurrentlyPaused,
  SUBSCRIPTION_LABELS,
} from '../utils/format';
import { PinPromptModal } from './PinPromptModal';
import { TermsModal } from './TermsModal';

type OwnerTabId = 'payments' | 'team' | 'settings';

interface OwnerPortalViewProps {
  apiUrl: string;
  session: OwnerSessionResponse;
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
  onRefreshToken,
  onLogout,
}: OwnerPortalViewProps) {
  const [activeTab, setActiveTab] = useState<OwnerTabId>('payments');
  const [hideAmounts, setHideAmounts] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);

  // Summary & Live payments
  const [summary, setSummary] = useState<OwnerSummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [paymentSearch, setPaymentSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | 'yape' | 'plin'>('all');
  const seenPaymentIdsRef = useRef<Set<string>>(new Set());
  const verifiedPinRef = useRef<string | null>(null);

  // Team & Pairing
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [pairingResult, setPairingResult] = useState<PairingCodeResponse | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [countdownText, setCountdownText] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [editingAliasDevice, setEditingAliasDevice] = useState<DeviceItem | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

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
          onLogout('Tu sesión venció. Vuelve a ingresar.');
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
      setErrorBanner(err instanceof Error ? err.message : 'No pudimos cargar tus cobros.');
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
      setErrorBanner(err instanceof Error ? err.message : 'No pudimos cargar tus equipos.');
    } finally {
      setLoadingDevices(false);
    }
  }, [apiUrl, session.access_token, handleAuthError]);

  const loadSettings = useCallback(async () => {
    try {
      const data = await fetchTenantSettings(apiUrl, session.access_token);
      if (data.settings) setSettings(data.settings);
    } catch {
      // Initial settings already come from login/summary
    }
  }, [apiUrl, session.access_token]);

  useEffect(() => {
    void loadSummary();
    void loadSettings();
    void loadDevices();
  }, [loadSummary, loadSettings, loadDevices]);

  // Render QR + live 5-min countdown when pairingResult exists
  useEffect(() => {
    if (!pairingResult?.qr_payload) {
      setQrDataUrl(null);
      setCountdownText('');
      return;
    }
    void QRCode.toDataURL(pairingResult.qr_payload, {
      width: 210,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));

    setCountdownText(formatCountdownMmSs(pairingResult.expires_at));
    const timer = window.setInterval(() => {
      const next = formatCountdownMmSs(pairingResult.expires_at);
      setCountdownText(next);
    }, 1000);
    return () => window.clearInterval(timer);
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
          recent_payments: [incoming, ...prev.recent_payments].slice(0, 40),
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

  const askPinFor = (opts: {
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    action: (pin: string) => Promise<void>;
  }) => {
    setPinModal({ open: true, ...opts });
  };

  const applyWorkerPatch = async (
    device: DeviceItem,
    payload: PatchDevicePayload,
    successMsg: string,
    title?: string,
    description?: string,
  ) => {
    const runWithPin = async (pin: string) => {
      try {
        await patchDeviceControl(apiUrl, session.access_token, device.id, payload, pin);
        verifiedPinRef.current = pin;
        showToast(successMsg);
        await loadDevices();
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          verifiedPinRef.current = null;
        }
        throw err;
      }
    };

    if (verifiedPinRef.current) {
      try {
        await runWithPin(verifiedPinRef.current);
        return;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 403)) {
          setErrorBanner(err instanceof Error ? err.message : 'No pudimos actualizar este equipo.');
          return;
        }
      }
    }

    askPinFor({
      title: title ?? 'Confirmar cambio en equipo',
      description:
        description ??
        `Ingresa tu PIN de 4 dígitos para actualizar "${device.alias || device.device_name}".`,
      confirmLabel: 'Confirmar',
      action: runWithPin,
    });
  };

  const handleSaveAlias = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingAliasDevice) return;
    const target = editingAliasDevice;
    const nextAlias = aliasDraft.trim() || null;
    setEditingAliasDevice(null);
    await applyWorkerPatch(
      target,
      { alias: nextAlias },
      nextAlias ? `Nombre actualizado a "${nextAlias}".` : 'Alias restablecido.',
      'Cambiar nombre del equipo',
      `Confirma tu PIN para renombrar "${target.alias || target.device_name}".`,
    );
  };

  const ownerListener = useMemo(
    () => devices.find((d) => d.role === 'owner_listener' && !d.is_revoked) ?? null,
    [devices],
  );
  const workers = useMemo(
    () => devices.filter((d) => d.role === 'worker_speaker'),
    [devices],
  );

  const filteredPayments = useMemo(() => {
    const list = summary?.recent_payments ?? [];
    const q = paymentSearch.trim().toLowerCase();
    return list.filter((p) => {
      if (providerFilter === 'yape' && p.provider !== 'yape') return false;
      if (providerFilter === 'plin' && !p.provider.startsWith('plin')) return false;
      if (!q) return true;
      return (
        p.sender_name.toLowerCase().includes(q) ||
        formatProviderLabel(p.provider).toLowerCase().includes(q)
      );
    });
  }, [summary?.recent_payments, paymentSearch, providerFilter]);

  const quickPauseActive = Boolean(
    settings.quick_pause_until && new Date(settings.quick_pause_until).getTime() > Date.now(),
  );
  const subStatus = summary?.subscription_status ?? 'onboarding';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/pagoalert-mark.svg" alt="PagoAlert" className="brand-mark-img" />
          <div>
            <div className="brand-title">{session.business_name}</div>
            <div className="brand-sub">Portal del Dueño · PagoAlert</div>
          </div>
        </div>

        <div className="auth-bar">
          <span
            className={`pa-live-pill ${
              wsStatus === 'connected' ? 'is-live' : 'is-reconnecting'
            }`}
          >
            <span className="pa-live-dot" />
            {wsStatus === 'connected' ? 'En vivo' : 'Reconectando...'}
          </span>

          <button type="button" className="btn btn-sm btn-secondary" onClick={() => onLogout()}>
            <LogOut size={15} />
            Cerrar sesión
          </button>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Secciones del negocio">
        <button
          type="button"
          className={`nav-tab ${activeTab === 'payments' ? 'active' : ''}`}
          onClick={() => setActiveTab('payments')}
        >
          <Wallet size={17} />
          Cobros en vivo
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'team' ? 'active' : ''}`}
          onClick={() => setActiveTab('team')}
        >
          <Users size={17} />
          Equipo y Cajas
          <span className="nav-count">{workers.filter((w) => !w.is_revoked).length}</span>
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          <Settings size={17} />
          Ajustes
        </button>
      </nav>

      <main className="main-content">
        {errorBanner && <div className="alert alert-error">{errorBanner}</div>}
        {toast && <div className="alert alert-success">{toast}</div>}

        {activeTab === 'payments' && (
          <section className="page-section">
            {/* Hero Gradient Summary */}
            <div className="pa-hero-card">
              <div className="pa-hero-top">
                <div>
                  <span className="pa-hero-label">Cobrado hoy</span>
                  {loadingSummary && !summary ? (
                    <div
                      className="pa-skeleton"
                      style={{ height: 46, width: 190, marginTop: 6, opacity: 0.35 }}
                    />
                  ) : (
                    <div className="pa-hero-amount pa-tnum">
                      {hideAmounts
                        ? 'S/ •••••'
                        : formatMoneyCents(summary?.today_cents ?? 0)}
                    </div>
                  )}
                </div>

                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-sm pa-btn-glass"
                    onClick={() => setHideAmounts((v) => !v)}
                    aria-label={hideAmounts ? 'Mostrar montos' : 'Ocultar montos'}
                  >
                    {hideAmounts ? <Eye size={16} /> : <EyeOff size={16} />}
                    {hideAmounts ? 'Mostrar cifras' : 'Ocultar cifras'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm pa-btn-glass"
                    onClick={() => void loadSummary()}
                    disabled={loadingSummary}
                  >
                    <RefreshCw size={15} />
                    Actualizar
                  </button>
                </div>
              </div>

              <div className="pa-hero-submetrics">
                <div className="pa-hero-subitem">
                  <span>Ayer</span>
                  <strong className="pa-tnum">
                    {hideAmounts
                      ? 'S/ ••••'
                      : formatMoneyCents(summary?.yesterday_cents ?? 0)}
                  </strong>
                </div>
                <div className="pa-hero-subitem">
                  <span>Últimos 7 días</span>
                  <strong className="pa-tnum">
                    {hideAmounts
                      ? 'S/ ••••'
                      : formatMoneyCents(summary?.last_7_days_cents ?? 0)}
                  </strong>
                </div>
                <div className="pa-hero-subitem">
                  <span>Estado del plan</span>
                  <strong>{SUBSCRIPTION_LABELS[subStatus]}</strong>
                </div>
                <div className="pa-hero-subitem">
                  <span>Teléfono lector principal</span>
                  <strong>
                    {ownerListener
                      ? ownerListener.heartbeat?.nls_connected === false ||
                        ownerListener.heartbeat?.status === 'listener_down'
                        ? '🔴 Lectura de avisos detenida'
                        : ownerListener.heartbeat?.status === 'online'
                          ? '🟢 En línea'
                          : ownerListener.heartbeat?.status === 'verifying'
                            ? '🟡 Verificando'
                            : '🔴 Sin señal'
                      : 'Sin vincular aún'}
                  </strong>
                </div>
              </div>
            </div>

            {quickPauseActive && (
              <div className="alert alert-warning">
                <span>
                  <strong>Pausa personal activa</strong> hasta{' '}
                  {formatDateLima(settings.quick_pause_until)} — tus cajas no anuncian cobros
                  temporalmente.
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    askPinFor({
                      title: 'Reanudar alertas en cajas',
                      description: 'Confirma tu PIN para volver a anunciar los cobros.',
                      confirmLabel: 'Reanudar ahora',
                      action: async (pin) => {
                        const res = await patchTenantSettings(apiUrl, session.access_token, {
                          pin,
                          quick_pause_until: null,
                        });
                        setSettings(res.settings);
                        showToast('Alertas reanudadas.');
                      },
                    })
                  }
                >
                  Reanudar ahora
                </button>
              </div>
            )}

            <div className="panel-card">
              <div className="panel-card-header">
                <div>
                  <h2>Cobros recientes ({filteredPayments.length})</h2>
                  <p className="pa-muted">
                    El código de seguridad (3 dígitos) es solo visual cuando está activado.
                  </p>
                </div>

                <div className="chip-row">
                  {(
                    [
                      ['all', 'Todos'],
                      ['yape', 'Yape'],
                      ['plin', 'Plin'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`chip ${providerFilter === val ? 'chip-active' : ''}`}
                      onClick={() => setProviderFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="search"
                placeholder="Buscar por nombre del cliente o billetera..."
                value={paymentSearch}
                onChange={(e) => setPaymentSearch(e.target.value)}
              />

              {filteredPayments.length === 0 ? (
                <div className="empty-state" style={{ border: 'none', padding: '24px 12px' }}>
                  <div className="empty-state-icon">
                    <Inbox size={26} />
                  </div>
                  <p className="fw-bold">Aún no hay cobros hoy</p>
                  <p className="pa-muted">
                    Cuando llegue un Yape o Plin aparecerá aquí al instante.
                  </p>
                </div>
              ) : (
                <div className="table-wrap" style={{ boxShadow: 'none' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Monto</th>
                        <th>Billetera</th>
                        <th>Cliente</th>
                        <th>Código (solo visual)</th>
                        <th>Hace</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPayments.map((p) => (
                        <tr key={p.id}>
                          <td className="fw-bold pa-tnum">
                            {hideAmounts
                              ? 'S/ •••'
                              : formatMoneyCents(p.amount_cents, p.currency)}
                          </td>
                          <td>
                            <span className={`pill-provider ${getProviderPillClass(p.provider)}`}>
                              {formatProviderLabel(p.provider)}
                            </span>
                          </td>
                          <td>{p.sender_name}</td>
                          <td className="mono">
                            {p.security_code ? (
                              <span className="sec-code-badge">{p.security_code}</span>
                            ) : (
                              <span className="pa-muted">—</span>
                            )}
                          </td>
                          <td className="pa-muted">{formatRelativeTime(p.occurred_at_ms)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {activeTab === 'team' && (
          <section className="page-section">
            <div className="section-header">
              <div>
                <h1>Equipo y Cajas</h1>
                <p className="pa-muted">
                  Conecta celulares o pantallas de mostrador y controla el audio, pausas o accesos
                  de cada equipo.
                </p>
              </div>
              <div className="header-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void loadDevices()}
                  disabled={loadingDevices}
                >
                  <RefreshCw size={16} />
                  Actualizar
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    askPinFor({
                      title: 'Añadir trabajador o caja',
                      description:
                        'Ingresa tu PIN de 4 dígitos para generar un código temporal (válido 5 minutos).',
                      confirmLabel: 'Generar código y QR',
                      action: async (pin) => {
                        const res = await createPairingCode(apiUrl, session.access_token, pin);
                        setPairingResult(res);
                        setCopiedCode(false);
                        showToast(`Código ${res.code} listo para vincular.`);
                      },
                    })
                  }
                >
                  <Plus size={17} />
                  Añadir trabajador
                </button>
              </div>
            </div>

            {pairingResult && (
              <div className="panel-card">
                <div className="panel-card-header">
                  <h2>Código de vinculación {countdownText === '00:00' ? 'vencido' : 'listo'}</h2>
                  <span
                    className={`badge pa-tnum ${
                      countdownText === '00:00' ? 'badge-sub-suspended' : 'badge-sub-trial'
                    }`}
                  >
                    <Clock size={14} />
                    {countdownText === '00:00'
                      ? 'Código vencido'
                      : `Expira en ${countdownText || '05:00'}`}
                  </span>
                </div>

                <div className="pairing-grid">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt={`QR vinculación ${pairingResult.code}`}
                      className="qr-image"
                      style={countdownText === '00:00' ? { opacity: 0.35 } : undefined}
                    />
                  )}
                  <div className="form-stack">
                    <span className="info-label">Código temporal de un solo uso</span>
                    <div className="row-actions">
                      <span className="pairing-code-big mono">{pairingResult.code}</span>
                      {countdownText === '00:00' ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            askPinFor({
                              title: 'Regenerar código y QR',
                              description:
                                'El código anterior venció. Ingresa tu PIN de 4 dígitos para generar uno nuevo.',
                              confirmLabel: 'Regenerar código',
                              action: async (pin) => {
                                const res = await createPairingCode(apiUrl, session.access_token, pin);
                                setPairingResult(res);
                                setCopiedCode(false);
                                showToast(`Nuevo código ${res.code} listo.`);
                              },
                            })
                          }
                        >
                          <RefreshCw size={15} />
                          Regenerar código
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => {
                            void navigator.clipboard?.writeText(pairingResult.code);
                            setCopiedCode(true);
                            window.setTimeout(() => setCopiedCode(false), 2000);
                          }}
                        >
                          {copiedCode ? <Check size={15} /> : <Copy size={15} />}
                          {copiedCode ? 'Copiado' : 'Copiar'}
                        </button>
                      )}
                    </div>
                    <p className="pa-muted">
                      {countdownText === '00:00'
                        ? 'Este código ya venció. Genera uno nuevo para vincular otra caja.'
                        : 'Escanea el QR desde la app Android ("Soy trabajador") o ingresa este código en "Vista Caja".'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {workers.length === 0 ? (
              <div className="empty-state">
                <div className="empty-state-icon">
                  <Users size={26} />
                </div>
                <p className="fw-bold">Tu negocio aún no tiene cajas vinculadas</p>
                <p className="pa-muted">
                  Agrega un trabajador para que escuche los cobros en mostrador.
                </p>
              </div>
            ) : (
              <div className="cards-grid">
                {workers.map((w) => {
                  const visualState = getWorkerVisualState(w);
                  const muted = isDeviceCurrentlyMuted(w);
                  const paused = isDeviceCurrentlyPaused(w);
                  const hb = w.heartbeat;
                  const lastSeen = hb?.last_heartbeat_at || hb?.last_seen_at || w.last_seen_at;

                  return (
                    <article key={w.id} className="worker-card">
                      <div className="worker-card-head">
                        <div>
                          <div className="row-actions">
                            <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                              {w.alias || w.device_name}
                            </h3>
                            {!w.is_revoked && (
                              <button
                                type="button"
                                className="btn-icon"
                                style={{ minWidth: 32, minHeight: 32 }}
                                aria-label="Editar nombre del equipo"
                                onClick={() => {
                                  setEditingAliasDevice(w);
                                  setAliasDraft(w.alias || w.device_name);
                                }}
                              >
                                <Edit3 size={15} />
                              </button>
                            )}
                          </div>
                          {w.alias && <p className="pa-caption">{w.device_name}</p>}
                        </div>

                        <span className={`badge badge-worker-${visualState}`}>
                          {visualState === 'active' && (
                            <>
                              <Volume2 size={13} />
                              Activo
                            </>
                          )}
                          {visualState === 'muted' && (
                            <>
                              <VolumeX size={13} />
                              Silenciado (solo audio)
                            </>
                          )}
                          {visualState === 'paused' && (
                            <>
                              <PauseCircle size={13} />
                              Pausado (sin alertas)
                            </>
                          )}
                          {visualState === 'revoked' && (
                            <>
                              <Trash2 size={13} />
                              Revocado
                            </>
                          )}
                        </span>
                      </div>

                      {!w.is_revoked && (
                        <div className="worker-telemetry">
                          <span>
                            {hb?.status === 'online' ? '🟢 Conectado' : '⚪ En espera'} ·{' '}
                            {formatRelativeTime(lastSeen)}
                          </span>
                          {hb?.battery_pct != null && (
                            <span>
                              <Battery size={13} style={{ verticalAlign: 'middle' }} />{' '}
                              {hb.battery_pct}%
                            </span>
                          )}
                          {hb?.volume_zero && (
                            <span className="text-danger fw-bold">⚠ Volumen en 0</span>
                          )}
                          {hb?.bt_connected && (
                            <span>
                              <Bluetooth size={13} style={{ verticalAlign: 'middle' }} /> Parlante
                              BT
                            </span>
                          )}
                        </div>
                      )}

                      {!w.is_revoked && (
                        <div className="worker-controls-grid">
                          <button
                            type="button"
                            className={`btn btn-sm ${muted ? 'btn-active-outline' : 'btn-warn-outline'}`}
                            title="Solo apaga la voz y avisos push. El trabajador sigue viendo los pagos en pantalla."
                            onClick={() =>
                              void applyWorkerPatch(
                                w,
                                { is_muted: !muted, muted_until: null },
                                !muted
                                  ? `"${w.alias || w.device_name}" silenciado (solo visual).`
                                  : `Audio activado para "${w.alias || w.device_name}".`,
                                !muted ? 'Silenciar audio del equipo' : 'Reactivar audio del equipo',
                                !muted
                                  ? 'Solo apagará la voz y avisos push; seguirá viendo los pagos en pantalla.'
                                  : 'Volverá a anunciar los cobros con voz en este equipo.',
                              )
                            }
                          >
                            {muted ? <Volume2 size={14} /> : <VolumeX size={14} />}
                            {muted ? 'Con audio' : 'Silenciar'}
                          </button>

                          <button
                            type="button"
                            className={`btn btn-sm ${paused ? 'btn-active-outline' : 'btn-paused-outline'}`}
                            title="Detiene temporalmente todas las alertas hacia este equipo."
                            onClick={() =>
                              void applyWorkerPatch(
                                w,
                                { is_paused: !paused, paused_until: null },
                                !paused
                                  ? `"${w.alias || w.device_name}" pausado (sin alertas).`
                                  : `Alertas reanudadas para "${w.alias || w.device_name}".`,
                                !paused ? 'Pausar alertas del equipo' : 'Reanudar alertas del equipo',
                                !paused
                                  ? 'Detendrá temporalmente todas las alertas hacia este equipo.'
                                  : 'Volverá a recibir alertas de cobro en este equipo.',
                              )
                            }
                          >
                            {paused ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
                            {paused ? 'Reanudar' : 'Pausar'}
                          </button>

                          <button
                            type="button"
                            className="btn btn-sm btn-danger-outline"
                            title="Desconecta y elimina este equipo de tu negocio."
                            onClick={() =>
                              askPinFor({
                                title: `Revocar "${w.alias || w.device_name}"`,
                                description:
                                  'Desconectará y eliminará este equipo permanentemente. Tendrás que vincularlo de nuevo si vuelve a trabajar.',
                                confirmLabel: 'Revocar acceso',
                                danger: true,
                                action: async (pin) => {
                                  await revokeDevice(apiUrl, session.access_token, w.id, pin);
                                  showToast(`Equipo "${w.alias || w.device_name}" revocado.`);
                                  await loadDevices();
                                },
                              })
                            }
                          >
                            <Trash2 size={14} />
                            Revocar
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeTab === 'settings' && (
          <section className="page-section">
            <div className="section-header">
              <div>
                <h1>Ajustes del Negocio</h1>
                <p className="pa-muted">
                  Personaliza la visibilidad del código de seguridad, pausa temporal y horarios de
                  atención.
                </p>
              </div>
            </div>

            <div className="panel-card">
              <h2>Pausa rápida (&quot;Modo personal 1 hora&quot;)</h2>
              <p className="pa-muted">
                Útil cuando vas a recibir cobros personales y no deseas que suenen en el local.
              </p>
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString();
                    askPinFor({
                      title: 'Activar pausa rápida (1 hora)',
                      description: 'Las cajas no anunciarán nuevos pagos durante los próximos 60 min.',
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
                  <PauseCircle size={16} />
                  Pausar 1 hora
                </button>
                {quickPauseActive && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      askPinFor({
                        title: 'Reanudar alertas',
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
                    <PlayCircle size={16} />
                    Reanudar ahora
                  </button>
                )}
              </div>
            </div>

            <div className="panel-card">
              <h2>Privacidad y Horario Comercial</h2>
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
                    Mostrar código de seguridad de Yape (3 dígitos) solo en pantalla —{' '}
                    <strong>nunca se lee en voz alta ni se guarda permanentemente</strong>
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
                  <span>Anunciar cobros solo dentro de mi horario de atención</span>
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
                        <span>Hora de apertura</span>
                        <input
                          type="time"
                          className="mono"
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
                        <span>Hora de cierre</span>
                        <input
                          type="time"
                          className="mono"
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

                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      if (
                        settings.active_hours.enabled &&
                        (!/^\d{2}:\d{2}$/.test(settings.active_hours.start_hhmm) ||
                          !/^\d{2}:\d{2}$/.test(settings.active_hours.end_hhmm))
                      ) {
                        setErrorBanner(
                          'Selecciona una hora de apertura y cierre válida (formato HH:MM).',
                        );
                        return;
                      }
                      setErrorBanner(null);
                      askPinFor({
                        title: 'Guardar ajustes',
                        description: 'Confirma tu PIN de 4 dígitos para aplicar los cambios.',
                        confirmLabel: 'Guardar cambios',
                        action: async (pin) => {
                          const res = await patchTenantSettings(apiUrl, session.access_token, {
                            pin,
                            active_hours: settings.active_hours,
                            show_security_code: settings.show_security_code,
                          });
                          setSettings(res.settings);
                          showToast('Ajustes guardados correctamente.');
                        },
                      });
                    }}
                  >
                    Guardar ajustes
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setTermsOpen(true)}
                  >
                    <ShieldCheck size={16} />
                    Términos y Condiciones
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Edit Alias Modal */}
      {editingAliasDevice && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <div>
                <h2>Editar nombre de caja</h2>
                <p className="pa-muted">Equipo: {editingAliasDevice.device_name}</p>
              </div>
            </div>
            <form onSubmit={handleSaveAlias} className="form-stack">
              <label className="field">
                <span>Nombre visible (alias)</span>
                <input
                  type="text"
                  placeholder="Ej. Caja Principal / Turno Tarde"
                  value={aliasDraft}
                  onChange={(e) => setAliasDraft(e.target.value)}
                  autoFocus
                />
              </label>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingAliasDevice(null)}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary">
                  Guardar nombre
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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

      <TermsModal open={termsOpen} onClose={() => setTermsOpen(false)} />
    </div>
  );
}
