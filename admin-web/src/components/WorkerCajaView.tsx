import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, fetchWorkerTodayPayments } from '../api/adminClient';
import { useRealtimeSocket } from '../hooks/useRealtimeSocket';
import type {
  HeartbeatState,
  RealtimeMessage,
  WorkerPairResponse,
  WorkerPaymentItem,
} from '../types';
import {
  formatMoneyCents,
  formatProviderLabel,
  formatRelativeTime,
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

function speakPaymentSafely(item: WorkerPaymentItem): void {
  // REGLA ESTRICTA: El código de seguridad de Yape NUNCA se lee en voz alta por TTS.
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const soles = (item.amount_cents / 100).toFixed(2).replace('.', ' con ');
    const text = item.is_grouped_summary
      ? 'Revisar celular del dueño, hay pagos agrupados.'
      : `Pago recibido de ${item.sender_name}, ${soles} soles.`;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-PE';
    utterance.rate = 1.02;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis errors
  }
}

export function WorkerCajaView({
  apiUrl,
  session,
  onRefreshToken,
  onLogout,
}: WorkerCajaViewProps) {
  const [payments, setPayments] = useState<WorkerPaymentItem[]>([]);
  const [ownerStatus, setOwnerStatus] = useState<{
    state: HeartbeatState;
    nlsConnected: boolean;
  }>({ state: 'unknown', nlsConnected: true });
  const [subAlert, setSubAlert] = useState<string | null>(null);
  const [browserVoiceOn, setBrowserVoiceOn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());

  const loadToday = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchWorkerTodayPayments(apiUrl, session.access_token, 0);
      const next = res.items ?? [];
      for (const item of next) {
        seenIdsRef.current.add(item.id);
      }
      setPayments(next);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const nextToken = await onRefreshToken();
        if (!nextToken) {
          onLogout('Sesión de caja revocada o expirada.');
          return;
        }
      } else {
        setError(err instanceof Error ? err.message : 'Error cargando pagos del día');
      }
    } finally {
      setLoading(false);
    }
  }, [apiUrl, session.access_token, onRefreshToken, onLogout]);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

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
          setSubAlert(
            String(msg.data.message || 'SERVICIO PAUSADO — Revisar Yape/Plin manualmente'),
          );
        } else if (status === 'past_due') {
          setSubAlert('Suscripción por vencer (en periodo de gracia).');
        } else {
          setSubAlert(null);
        }
        return;
      }

      if (msg.type === 'device.revoked') {
        onLogout('Esta caja fue revocada por el dueño.');
        return;
      }

      if (msg.type === 'payment.new' || msg.type === 'payment.grouped_summary') {
        const d = msg.data;
        const id = String(d.id || msg.event_id || Date.now());
        if (seenIdsRef.current.has(id)) return;
        seenIdsRef.current.add(id);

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
        };

        setPayments((prev) => [incoming, ...prev]);
        if (browserVoiceOn) {
          playBrowserChime();
          speakPaymentSafely(incoming);
        }
      }
    },
    [browserVoiceOn, onLogout],
  );

  const wsStatus = useRealtimeSocket({
    baseUrl: apiUrl,
    token: session.access_token,
    enabled: true,
    onMessage: handleWsMessage,
    onRevoked: (reason) => onLogout(reason),
  });

  const latest = payments[0] ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">Y/P</div>
          <div>
            <div className="brand-title">{session.business_name} — Vista Caja</div>
            <div className="brand-sub">
              WebSocket:{' '}
              {wsStatus === 'connected'
                ? '🟢 En vivo'
                : wsStatus === 'reconnecting' || wsStatus === 'connecting'
                  ? '🟡 Conectando...'
                  : '🔴 Desconectado'}
            </div>
          </div>
        </div>

        <div className="auth-bar">
          <button
            type="button"
            className={`btn btn-sm btn-dark-ghost ${browserVoiceOn ? 'active' : ''}`}
            onClick={() => {
              const next = !browserVoiceOn;
              setBrowserVoiceOn(next);
              if (next) playBrowserChime();
            }}
          >
            {browserVoiceOn ? '🔊 Voz Web ON' : '🔇 Voz Web OFF'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => {
              playBrowserChime();
              if (latest) speakPaymentSafely(latest);
            }}
          >
            Probar sonido
          </button>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadToday()}>
            ↻ Actualizar
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => onLogout()}>
            Salir de Caja
          </button>
        </div>
      </header>

      <main className="main-content">
        {ownerStatus.state === 'offline' && (
          <div className="alert alert-error">
            <strong>
              {ownerStatus.nlsConnected
                ? 'Celular del dueño sin señal:'
                : 'Listener de notificaciones caído en celular del dueño:'}
            </strong>{' '}
            Pedir captura de Yape/Plin al cliente hasta que vuelva la conexión.
          </div>
        )}
        {ownerStatus.state === 'verifying' && (
          <div className="alert alert-info">
            <span>Verificando señal del celular del dueño...</span>
          </div>
        )}

        {subAlert && (
          <div className="alert alert-error">
            <strong>Aviso de Suscripción:</strong> {subAlert}
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        <div className="worker-hero-card">
          <div className="worker-hero-label">Último pago recibido</div>
          {latest ? (
            <>
              <div className="worker-hero-amount">
                {formatMoneyCents(latest.amount_cents, latest.currency)}
              </div>
              <div className="worker-hero-meta">
                <span className="pill-provider">{formatProviderLabel(latest.provider)}</span>
                <strong>{latest.sender_name}</strong>
                <span className="muted">· {formatRelativeTime(latest.occurred_at_ms)}</span>
              </div>
              {latest.security_code && (
                <div className="sec-code-pill">
                  Código seguridad (solo pantalla):{' '}
                  <strong className="mono">{latest.security_code}</strong>
                </div>
              )}
            </>
          ) : (
            <div className="muted" style={{ padding: '12px 0' }}>
              {loading ? 'Cargando cobros de hoy...' : 'Esperando el primer cobro de hoy...'}
            </div>
          )}
        </div>

        <div className="panel-card">
          <div className="panel-card-header">
            <h2>Cobros de hoy ({payments.length})</h2>
            <span className="muted">Vista de caja (sin totales financieros)</span>
          </div>

          <div className="table-wrap" style={{ boxShadow: 'none' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Monto</th>
                  <th>App</th>
                  <th>Pagador</th>
                  <th>Cód. Seguridad</th>
                  <th>Hace</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="fw-bold">{formatMoneyCents(p.amount_cents, p.currency)}</td>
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
                    <td className="muted">{formatRelativeTime(p.occurred_at_ms)}</td>
                  </tr>
                ))}
                {payments.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center muted">
                      Sin cobros registrados hoy todavía.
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
