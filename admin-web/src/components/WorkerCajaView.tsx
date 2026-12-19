import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BellOff,
  LogOut,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { ApiError, fetchWorkerTodayPayments } from '../api/adminClient';
import { useRealtimeSocket } from '../hooks/useRealtimeSocket';
import type {
  HeartbeatState,
  RealtimeMessage,
  WorkerDeviceState,
  WorkerPairResponse,
  WorkerPaymentItem,
} from '../types';
import {
  formatMoneyCents,
  formatProviderLabel,
  formatRelativeTime,
  getProviderPillClass,
  isDeviceCurrentlyMuted,
  isDeviceCurrentlyPaused,
} from '../utils/format';

interface WorkerCajaViewProps {
  apiUrl: string;
  session: WorkerPairResponse;
  onRefreshToken: () => Promise<string | null>;
  onLogout: (reason?: string) => void;
}

function playBrowserChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore autoplay restriction errors
  }
}

function speakTextSafely(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-PE';
    utterance.rate = 1.02;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis errors
  }
}

function speakPaymentSafely(item: WorkerPaymentItem): void {
  // REGLA ESTRICTA: El código de seguridad de Yape NUNCA se lee en voz alta por TTS.
  const soles = (item.amount_cents / 100).toFixed(2).replace('.', ' con ');
  const text = item.is_grouped_summary
    ? 'Revisar celular del dueño, hay pagos agrupados.'
    : `Pago recibido de ${item.sender_name}, ${soles} soles.`;
  speakTextSafely(text);
}

export function WorkerCajaView({
  apiUrl,
  session,
  onRefreshToken,
  onLogout,
}: WorkerCajaViewProps) {
  const [payments, setPayments] = useState<WorkerPaymentItem[]>([]);
  const [deviceState, setDeviceState] = useState<WorkerDeviceState>({});
  const [ownerStatus, setOwnerStatus] = useState<{
    state: HeartbeatState;
    nlsConnected: boolean;
  }>({ state: 'unknown', nlsConnected: true });
  const [subAlert, setSubAlert] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);
  const [localMuted, setLocalMuted] = useState(false);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const wasPausedRef = useRef<boolean>(false);

  const ownerMuted = isDeviceCurrentlyMuted(deviceState);
  const ownerPaused = isDeviceCurrentlyPaused(deviceState);

  const loadToday = useCallback(async () => {
    if (revokedNotice) return;
    setLoading(true);
    try {
      const res = await fetchWorkerTodayPayments(apiUrl, session.access_token, 0);
      const next = res.items ?? [];
      for (const item of next) {
        seenIdsRef.current.add(item.id);
      }
      setPayments(next);
      if (res.device_state) {
        setDeviceState(res.device_state);
      }
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const nextToken = await onRefreshToken();
        if (!nextToken) {
          setRevokedNotice('Tu acceso fue retirado por el dueño o tu sesión venció.');
          return;
        }
      } else {
        setError(err instanceof Error ? err.message : 'No pudimos cargar los cobros de hoy.');
      }
    } finally {
      setLoading(false);
    }
  }, [apiUrl, session.access_token, onRefreshToken, revokedNotice]);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  useEffect(() => {
    if (wasPausedRef.current && !ownerPaused) {
      void loadToday();
    }
    wasPausedRef.current = ownerPaused;
  }, [ownerPaused, loadToday]);

  const handleWsMessage = useCallback(
    (msg: RealtimeMessage) => {
      if (msg.type === 'owner.status') {
        const rawStatus = String(msg.data.status || 'unknown');
        const nls = Boolean(msg.data.nls_connected ?? true);
        const mapped: HeartbeatState =
          rawStatus === 'online'
            ? 'online'
            : rawStatus === 'verifying'
              ? 'verifying'
              : 'offline';
        setOwnerStatus({ state: mapped, nlsConnected: nls });
        return;
      }

      if (msg.type === 'subscription.status') {
        const status = String(msg.data.status || '');
        if (status === 'suspended') {
          setSubAlert('Servicio en pausa por renovación pendiente — revisar Yape/Plin manualmente.');
        } else if (status === 'past_due') {
          setSubAlert('Plan por renovar (periodo de gracia).');
        } else {
          setSubAlert(null);
        }
        return;
      }

      if (msg.type === 'device.settings') {
        const d = msg.data;
        setDeviceState((prev) => ({
          ...prev,
          alias: typeof d.alias === 'string' || d.alias === null ? (d.alias as string | null) : prev.alias,
          is_muted: typeof d.is_muted === 'boolean' ? d.is_muted : prev.is_muted,
          muted_until:
            typeof d.muted_until === 'string' || d.muted_until === null
              ? (d.muted_until as string | null)
              : prev.muted_until,
          is_paused: typeof d.is_paused === 'boolean' ? d.is_paused : prev.is_paused,
          paused_until:
            typeof d.paused_until === 'string' || d.paused_until === null
              ? (d.paused_until as string | null)
              : prev.paused_until,
        }));
        return;
      }

      if (msg.type === 'device.revoked') {
        setRevokedNotice('Tu acceso fue retirado por el dueño.');
        return;
      }

      if (msg.type === 'payment.new' || msg.type === 'payment.grouped_summary') {
        const d = msg.data;
        const id = String(d.id || msg.event_id || Date.now());
        if (seenIdsRef.current.has(id)) return;
        seenIdsRef.current.add(id);

        const isRemoteMuted = Boolean(d.muted);
        const incoming: WorkerPaymentItem = {
          id,
          provider: String(d.provider || 'yape'),
          amount_cents: Number(d.amount_cents || 0),
          currency: String(d.currency || 'PEN'),
          sender_name: String(d.sender_name || 'Cliente'),
          security_code:
            typeof d.security_code === 'string' && d.security_code ? d.security_code : null,
          occurred_at_ms: Number(d.occurred_at_ms || msg.emitted_at || Date.now()),
          is_grouped_summary: Boolean(
            d.is_grouped_summary ?? msg.type === 'payment.grouped_summary',
          ),
          muted: isRemoteMuted,
        };

        setPayments((prev) => [incoming, ...prev]);
        setFreshId(id);

        if (!localMuted && !isRemoteMuted && !ownerMuted && !ownerPaused) {
          playBrowserChime();
          speakPaymentSafely(incoming);
        }
      }
    },
    [localMuted, ownerMuted, ownerPaused],
  );

  const wsStatus = useRealtimeSocket({
    baseUrl: apiUrl,
    token: session.access_token,
    enabled: !revokedNotice,
    onMessage: handleWsMessage,
    onRevoked: () => setRevokedNotice('Tu acceso fue retirado por el dueño.'),
  });

  const latest = payments[0] ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/pagoalert-mark.svg" alt="PagoAlert" className="brand-mark-img" />
          <div>
            <div className="brand-title">
              {session.business_name}
              {deviceState.alias ? ` · ${deviceState.alias}` : ' · Vista Caja'}
            </div>
            <div className="brand-sub">Mostrador en tiempo real</div>
          </div>
        </div>

        <div className="auth-bar">
          <span
            className={`pa-live-pill ${
              revokedNotice
                ? 'is-offline'
                : wsStatus === 'connected'
                  ? 'is-live'
                  : 'is-reconnecting'
            }`}
          >
            <span className="pa-live-dot" />
            {revokedNotice
              ? 'Acceso retirado'
              : wsStatus === 'connected'
                ? 'En vivo'
                : 'Reconectando en vivo...'}
          </span>

          <button
            type="button"
            className={`btn btn-sm ${localMuted ? 'btn-warn-outline' : 'btn-secondary'}`}
            onClick={() => setLocalMuted((v) => !v)}
            disabled={Boolean(revokedNotice)}
          >
            {localMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            {localMuted ? 'Activar audio' : 'Silenciar audio'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => {
              playBrowserChime();
              speakTextSafely('Prueba de sonido de PagoAlert. Tus cobros se escucharán así.');
            }}
            disabled={Boolean(revokedNotice)}
          >
            Probar sonido
          </button>

          {latest && (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                playBrowserChime();
                speakPaymentSafely(latest);
              }}
              disabled={Boolean(revokedNotice)}
            >
              <RotateCcw size={15} />
              Repetir último
            </button>
          )}

          <button type="button" className="btn btn-sm btn-secondary" onClick={() => onLogout()}>
            <LogOut size={15} />
            Salir
          </button>
        </div>
      </header>

      <main className="main-content">
        {revokedNotice && (
          <div className="alert alert-error">
            <div className="alert-inner">
              <BellOff size={18} />
              <strong>{revokedNotice}</strong>
            </div>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => onLogout()}>
              Volver al inicio
            </button>
          </div>
        )}

        {!revokedNotice && ownerPaused && (
          <div className="alert alert-paused">
            <div className="alert-inner">
              <PauseCircle size={18} />
              <strong>Pausado por el dueño — no recibirás nuevas alertas</strong>
            </div>
          </div>
        )}

        {!revokedNotice && !ownerPaused && ownerMuted && (
          <div className="alert alert-warning">
            <div className="alert-inner">
              <VolumeX size={18} />
              <strong>Silenciado por el dueño (solo visual)</strong> — ves los cobros en pantalla
              sin voz ni avisos.
            </div>
          </div>
        )}

        {!revokedNotice && localMuted && !ownerMuted && !ownerPaused && (
          <div className="alert alert-warning">
            <div className="alert-inner">
              <VolumeX size={18} />
              <strong>Audio silenciado en este equipo</strong> — toca &quot;Activar audio&quot; para
              volver a escuchar.
            </div>
          </div>
        )}

        {!revokedNotice && ownerStatus.state === 'offline' && (
          <div className="alert alert-error">
            <div className="alert-inner">
              <WifiOff size={18} />
              <div>
                <strong>
                  {ownerStatus.nlsConnected
                    ? 'Celular del dueño sin señal'
                    : 'Lectura de notificaciones detenida en el celular del dueño'}
                </strong>{' '}
                — Pide captura de Yape o Plin al cliente hasta que vuelva la conexión.
              </div>
            </div>
          </div>
        )}

        {subAlert && <div className="alert alert-error">{subAlert}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <div
          className={`worker-hero-card ${latest && freshId === latest.id ? 'is-fresh' : ''}`}
          aria-live="polite"
        >
          <div className="panel-card-header" style={{ width: '100%' }}>
            <span className="worker-hero-label">Último pago recibido</span>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => void loadToday()}
              disabled={loading || Boolean(revokedNotice)}
            >
              <RefreshCw size={15} />
              Actualizar
            </button>
          </div>

          {loading && !latest ? (
            <div className="form-stack" style={{ width: '100%' }}>
              <div className="pa-skeleton" style={{ height: 52, width: '42%' }} />
              <div className="pa-skeleton" style={{ height: 22, width: '60%' }} />
            </div>
          ) : latest ? (
            <>
              <div className="worker-hero-amount pa-tnum">
                {formatMoneyCents(latest.amount_cents, latest.currency)}
              </div>
              <div className="worker-hero-meta">
                <span className={`pill-provider ${getProviderPillClass(latest.provider)}`}>
                  {formatProviderLabel(latest.provider)}
                </span>
                <strong>{latest.sender_name}</strong>
                <span className="pa-muted">· {formatRelativeTime(latest.occurred_at_ms)}</span>
              </div>
              {latest.security_code && (
                <div className="sec-code-pill">
                  Código de seguridad (solo visual):{' '}
                  <strong className="mono">{latest.security_code}</strong>
                </div>
              )}
            </>
          ) : (
            <div className="pa-muted" style={{ padding: '12px 0' }}>
              Aún no hay cobros hoy. Cuando llegue un Yape o Plin aparecerá aquí al instante.
            </div>
          )}
        </div>

        <div className="panel-card">
          <div className="panel-card-header">
            <h2>Cobros de hoy ({payments.length})</h2>
            <span className="pa-muted">Lista de mostrador</span>
          </div>

          <div className="table-wrap" style={{ boxShadow: 'none' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Monto</th>
                  <th>Billetera</th>
                  <th>Pagador</th>
                  <th>Código (solo visual)</th>
                  <th>Hace</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="fw-bold pa-tnum">
                      {formatMoneyCents(p.amount_cents, p.currency)}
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
                {payments.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center pa-muted">
                      Aún no hay cobros hoy.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
