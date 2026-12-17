import { useEffect, useRef, useState } from 'react';
import { buildRealtimeWsUrl } from '../api/adminClient';
import type { RealtimeMessage } from '../types';

export type WsConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed';

interface UseRealtimeSocketOptions {
  baseUrl: string;
  token: string | null;
  enabled: boolean;
  onMessage: (msg: RealtimeMessage) => void;
  onRevoked?: (reason: string) => void;
}

export function useRealtimeSocket({
  baseUrl,
  token,
  enabled,
  onMessage,
  onRevoked,
}: UseRealtimeSocketOptions): WsConnectionState {
  const [status, setStatus] = useState<WsConnectionState>('closed');
  const onMessageRef = useRef(onMessage);
  const onRevokedRef = useRef(onRevoked);

  onMessageRef.current = onMessage;
  onRevokedRef.current = onRevoked;

  useEffect(() => {
    if (!enabled || !token) {
      setStatus('closed');
      return;
    }

    let cancelled = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const wsUrl = buildRealtimeWsUrl(baseUrl, token);
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setStatus('connected');
      };

      socket.onmessage = (event) => {
        if (cancelled || typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as RealtimeMessage;
          onMessageRef.current(parsed);
          if (parsed.type === 'device.revoked') {
            cancelled = true;
            setStatus('closed');
            onRevokedRef.current?.(
              typeof parsed.data?.reason === 'string'
                ? parsed.data.reason
                : 'Sesión revocada por el dueño'
            );
            socket?.close(1000, 'Device revoked');
          }
        } catch {
          // Ignore malformed non-JSON frame
        }
      };

      socket.onclose = (ev) => {
        if (cancelled) return;
        if (ev.code === 4001) {
          setStatus('closed');
          onRevokedRef.current?.(ev.reason || 'Sesión revocada o token expirado');
          return;
        }
        scheduleReconnect();
      };

      socket.onerror = () => {
        // onclose will trigger reconnect
      };
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      attempt += 1;
      setStatus('reconnecting');
      const delayMs = Math.min(20_000, 1000 * Math.pow(1.6, Math.min(attempt, 7)));
      reconnectTimer = window.setTimeout(connect, delayMs);
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (socket && socket.readyState <= WebSocket.OPEN) {
        socket.close(1000, 'Unmount');
      }
    };
  }, [baseUrl, token, enabled]);

  return status;
}
