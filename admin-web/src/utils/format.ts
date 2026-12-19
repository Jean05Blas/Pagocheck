import type {
  DeviceItem,
  PaymentProvider,
  SubscriptionStatus,
  TenantHeartbeat,
} from '../types';

const LIMA_TZ = 'America/Lima';

export function formatMoneyCents(cents: number | null | undefined, currency = 'PEN'): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) return '—';
  const amount = cents / 100;
  const symbol = currency === 'PEN' ? 'S/' : currency;
  return `${symbol} ${amount.toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTimeLima(input: string | number | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'number' ? new Date(input) : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

export function formatTimeLima(input: string | number | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'number' ? new Date(input) : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TZ,
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDateLima(input: string | number | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'number' ? new Date(input) : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatRelativeTime(input: string | number | null | undefined): string {
  if (!input) return 'Sin registro';
  const ts = typeof input === 'number' ? input : new Date(input).getTime();
  if (Number.isNaN(ts)) return 'Sin registro';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `hace ${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `hace ${diffHr} h`;
  const diffDays = Math.floor(diffHr / 24);
  return `hace ${diffDays} d`;
}

export function getDaysRemaining(endIso: string | null | undefined): number | null {
  if (!endIso) return null;
  const end = new Date(endIso).getTime();
  if (Number.isNaN(end)) return null;
  return Math.ceil((end - Date.now()) / (1000 * 60 * 60 * 24));
}

export function isFutureTimestamp(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  return Number.isFinite(ts) && ts > Date.now();
}

export function isDeviceCurrentlyMuted(device: {
  is_muted?: boolean;
  muted_until?: string | null;
}): boolean {
  return Boolean(device.is_muted) || isFutureTimestamp(device.muted_until);
}

export function isDeviceCurrentlyPaused(device: {
  is_paused?: boolean;
  paused_until?: string | null;
}): boolean {
  return Boolean(device.is_paused) || isFutureTimestamp(device.paused_until);
}

export type WorkerVisualState = 'active' | 'muted' | 'paused' | 'revoked';

export function getWorkerVisualState(device: DeviceItem): WorkerVisualState {
  if (device.is_revoked) return 'revoked';
  if (isDeviceCurrentlyPaused(device)) return 'paused';
  if (isDeviceCurrentlyMuted(device)) return 'muted';
  return 'active';
}

export function getHeartbeatLabel(
  hb: TenantHeartbeat | undefined,
  customerFriendly = false,
): {
  state: 'online' | 'verifying' | 'offline';
  label: string;
  detail: string;
} {
  if (!hb) {
    return {
      state: 'offline',
      label: 'Sin señal',
      detail: customerFriendly ? 'Esperando conexión' : 'Sin heartbeat',
    };
  }
  if (hb.nls_connected === false) {
    return {
      state: 'offline',
      label: customerFriendly ? 'Lectura de avisos detenida' : 'Listener caído',
      detail: customerFriendly ? 'Revisa los permisos en el celular principal' : 'NLS desconectado',
    };
  }
  if (hb.status === 'online') {
    return {
      state: 'online',
      label: 'En línea',
      detail: formatRelativeTime(hb.last_seen_at),
    };
  }
  if (hb.status === 'verifying') {
    return {
      state: 'verifying',
      label: 'Verificando',
      detail: formatRelativeTime(hb.last_seen_at),
    };
  }
  return {
    state: 'offline',
    label: 'Sin señal',
    detail: hb.last_seen_at ? formatRelativeTime(hb.last_seen_at) : 'Nunca conectado',
  };
}

export const SUBSCRIPTION_LABELS: Record<SubscriptionStatus, string> = {
  onboarding: 'Configuración inicial',
  trial: 'Prueba gratuita',
  active: 'Plan activo',
  past_due: 'Por renovar (gracia)',
  suspended: 'Servicio en pausa',
};

export const ADMIN_SUBSCRIPTION_LABELS: Record<SubscriptionStatus, string> = {
  onboarding: 'Onboarding',
  trial: 'Prueba (Trial)',
  active: 'Activa',
  past_due: 'Moroso (Gracia)',
  suspended: 'Suspendida',
};

export const PROVIDER_OPTIONS: Array<{
  value: PaymentProvider;
  label: string;
  defaultPackage: string;
}> = [
  { value: 'yape', label: 'Yape', defaultPackage: 'com.bcp.innovacxion.yapeapp' },
  { value: 'plin_bcp', label: 'Plin BCP', defaultPackage: 'com.bcp.bank.bcp' },
  { value: 'plin_ibk', label: 'Plin Interbank', defaultPackage: 'pe.com.interbank' },
  { value: 'plin_bbva', label: 'Plin BBVA', defaultPackage: 'com.bbva.nxt_peru' },
  {
    value: 'plin_scotia',
    label: 'Plin Scotiabank',
    defaultPackage: 'pe.com.scotiabank.blpm.android.client',
  },
  {
    value: 'plin_banbif',
    label: 'Plin BanBif',
    defaultPackage: 'pe.com.banBifBanking.icBanking.androidUI',
  },
  { value: 'plin_other', label: 'Plin Otros', defaultPackage: 'pe.com.plin.app' },
];

export function formatProviderLabel(provider: string): string {
  const found = PROVIDER_OPTIONS.find((p) => p.value === provider);
  return found ? found.label : provider;
}

export function getProviderPillClass(provider: string): string {
  if (provider === 'yape') return 'pa-pill-yape';
  if (provider.startsWith('plin')) return 'pa-pill-plin';
  return 'pa-pill-bank';
}

export function normalizePeruPhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('51') && digits.length === 11) {
    return digits.slice(2);
  }
  return digits;
}

export function formatCountdownMmSs(expiresAtIso: string): string {
  const diffSec = Math.max(0, Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000));
  const mm = String(Math.floor(diffSec / 60)).padStart(2, '0');
  const ss = String(diffSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
