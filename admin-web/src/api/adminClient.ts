import { getFallbackEnvFirebaseConfig } from '../lib/firebase';
import type {
  AdminFirebaseLoginResponse,
  AdminTenantItem,
  AuditLogItem,
  AuditLogsResponse,
  CreateRegexRulePayload,
  CreateTenantPayload,
  DeviceItem,
  OverviewResponse,
  OwnerFirebaseLoginPayload,
  OwnerFirebaseLoginResponse,
  OwnerFirebaseRegisterPayload,
  OwnerSessionResponse,
  OwnerSummaryResponse,
  PairingCodeResponse,
  PatchDevicePayload,
  PatchSettingsPayload,
  PublicConfigResponse,
  RegexRuleItem,
  RegexRulesListResponse,
  TenantSettings,
  TestRegexPayload,
  TestRegexResponse,
  UpdateSubscriptionPayload,
  WorkerDeviceState,
  WorkerPairPayload,
  WorkerPairResponse,
  WorkerPaymentItem,
} from '../types';

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export interface AdminClientConfig {
  baseUrl: string;
  adminKey?: string;
  bearerToken?: string;
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

export function getApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL;
  return typeof envUrl === 'string' && envUrl.trim() ? normalizeBaseUrl(envUrl) : '';
}

export function buildRealtimeWsUrl(rawBaseUrl: string, token: string): string {
  const base = normalizeBaseUrl(rawBaseUrl);
  const encoded = encodeURIComponent(token);
  if (!base) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/v1/realtime?token=${encoded}`;
  }
  const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsBase}/v1/realtime?token=${encoded}`;
}

function humanizeHttpError(status: number, serverMsg: string | null): string {
  if (serverMsg && !/\b(JWT|NLS|HMAC|RE2|ADB|TTL|409|401|403|429)\b/i.test(serverMsg)) {
    return serverMsg;
  }
  if (status === 401) return 'Tu sesión venció. Vuelve a ingresar.';
  if (status === 403) return 'No tienes permiso para realizar esta acción.';
  if (status === 409) return serverMsg || 'Este dato ya está registrado. Intenta iniciar sesión.';
  if (status === 429) return 'Demasiados intentos seguidos. Espera unos minutos.';
  if (status >= 500) return 'Tuvimos un problema en el servidor. Intenta nuevamente en unos segundos.';
  return serverMsg || 'No pudimos completar la operación.';
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
  auth?: { adminKey?: string; bearerToken?: string; extraHeaders?: Record<string, string> },
): Promise<T> {
  const base = normalizeBaseUrl(baseUrl);
  const url = `${base}${path}`;

  const headers = new Headers(init.headers);
  if (auth?.adminKey?.trim()) {
    headers.set('X-Admin-Key', auth.adminKey.trim());
  }
  if (auth?.bearerToken?.trim()) {
    headers.set('Authorization', `Bearer ${auth.bearerToken.trim()}`);
  }
  if (auth?.extraHeaders) {
    for (const [k, v] of Object.entries(auth.extraHeaders)) {
      headers.set(k, v);
    }
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers,
    });
  } catch {
    throw new ApiError(
      'No pudimos conectar. Revisa tu conexión a internet e intenta otra vez.',
      0,
    );
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');

  if (!res.ok) {
    const serverMsg =
      body && typeof body === 'object'
        ? (body as { message?: string; error?: string }).message ||
          (body as { error?: string }).error ||
          null
        : typeof body === 'string' && body
          ? body
          : null;

    throw new ApiError(humanizeHttpError(res.status, serverMsg), res.status, body);
  }

  return body as T;
}

// --- Public Config ---

export async function fetchPublicConfig(baseUrl: string): Promise<PublicConfigResponse> {
  try {
    const res = await requestJson<PublicConfigResponse>(baseUrl, '/v1/public-config');
    return {
      brand: res.brand || 'PagoAlert',
      invite_code_required: Boolean(res.invite_code_required),
      firebase: res.firebase ?? getFallbackEnvFirebaseConfig(),
      terms_version: res.terms_version || '2026-12-v1',
    };
  } catch {
    return {
      brand: 'PagoAlert',
      invite_code_required: false,
      firebase: getFallbackEnvFirebaseConfig(),
      terms_version: '2026-12-v1',
    };
  }
}

// --- Auth ---

export async function ownerFirebaseLogin(
  baseUrl: string,
  payload: OwnerFirebaseLoginPayload,
): Promise<OwnerFirebaseLoginResponse> {
  return requestJson<OwnerFirebaseLoginResponse>(baseUrl, '/v1/auth/owner/firebase-login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function ownerFirebaseRegister(
  baseUrl: string,
  payload: OwnerFirebaseRegisterPayload,
): Promise<OwnerSessionResponse> {
  return requestJson<OwnerSessionResponse>(baseUrl, '/v1/auth/owner/firebase-register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function adminFirebaseLogin(
  baseUrl: string,
  idToken: string,
): Promise<AdminFirebaseLoginResponse> {
  return requestJson<AdminFirebaseLoginResponse>(baseUrl, '/v1/auth/admin/firebase-login', {
    method: 'POST',
    body: JSON.stringify({ id_token: idToken }),
  });
}

export async function refreshAuthToken(
  baseUrl: string,
  refreshToken: string,
): Promise<{ access_token: string; refresh_token: string }> {
  return requestJson<{ access_token: string; refresh_token: string }>(
    baseUrl,
    '/v1/auth/refresh',
    {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken }),
    },
  );
}

export async function pairWorkerWeb(
  baseUrl: string,
  payload: WorkerPairPayload,
): Promise<WorkerPairResponse> {
  return requestJson<WorkerPairResponse>(baseUrl, '/v1/auth/worker/pair', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// --- Owner Portal ---

export async function fetchOwnerSummary(
  baseUrl: string,
  bearerToken: string,
): Promise<OwnerSummaryResponse> {
  return requestJson<OwnerSummaryResponse>(baseUrl, '/v1/payments/summary', {}, { bearerToken });
}

export async function fetchTenantSettings(
  baseUrl: string,
  bearerToken: string,
): Promise<{ settings: TenantSettings }> {
  return requestJson<{ settings: TenantSettings }>(
    baseUrl,
    '/v1/tenant/settings',
    {},
    { bearerToken },
  );
}

export async function patchTenantSettings(
  baseUrl: string,
  bearerToken: string,
  payload: PatchSettingsPayload,
): Promise<{ settings: TenantSettings }> {
  return requestJson<{ settings: TenantSettings }>(
    baseUrl,
    '/v1/tenant/settings',
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    { bearerToken },
  );
}

export async function fetchDevices(
  baseUrl: string,
  bearerToken: string,
): Promise<{ devices: DeviceItem[] }> {
  return requestJson<{ devices: DeviceItem[] }>(baseUrl, '/v1/devices', {}, { bearerToken });
}

export async function patchDeviceControl(
  baseUrl: string,
  bearerToken: string,
  deviceId: string,
  payload: PatchDevicePayload,
  pin?: string,
): Promise<{ device: DeviceItem }> {
  return requestJson<{ device: DeviceItem }>(
    baseUrl,
    `/v1/devices/${encodeURIComponent(deviceId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    {
      bearerToken,
      ...(pin ? { extraHeaders: { 'X-Owner-Pin': pin } } : {}),
    },
  );
}

export async function createPairingCode(
  baseUrl: string,
  bearerToken: string,
  pin: string,
): Promise<PairingCodeResponse> {
  return requestJson<PairingCodeResponse>(
    baseUrl,
    '/v1/pairing-codes',
    {
      method: 'POST',
      body: JSON.stringify({ pin }),
    },
    { bearerToken },
  );
}

export async function revokeDevice(
  baseUrl: string,
  bearerToken: string,
  deviceId: string,
  pin: string,
): Promise<{ revoked: boolean; device_id: string }> {
  return requestJson<{ revoked: boolean; device_id: string }>(
    baseUrl,
    `/v1/devices/${encodeURIComponent(deviceId)}`,
    {
      method: 'DELETE',
    },
    {
      bearerToken,
      extraHeaders: { 'X-Owner-Pin': pin },
    },
  );
}

// --- Worker Caja Web ---

export async function fetchWorkerTodayPayments(
  baseUrl: string,
  bearerToken: string,
  sinceTs = 0,
): Promise<{ items: WorkerPaymentItem[]; device_state?: WorkerDeviceState }> {
  return requestJson<{ items: WorkerPaymentItem[]; device_state?: WorkerDeviceState }>(
    baseUrl,
    `/v1/payments/today?since_ts=${encodeURIComponent(String(sinceTs))}`,
    {},
    { bearerToken },
  );
}

// --- Admin (/v1/admin/*) ---

export async function fetchOverview(config: AdminClientConfig): Promise<OverviewResponse> {
  const raw = await requestJson<OverviewResponse | { data?: OverviewResponse }>(
    config.baseUrl,
    '/v1/admin/overview',
    {},
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
  const data = 'tenants' in raw ? raw : raw.data;
  const tenants = data?.tenants ?? [];

  const summary = data?.summary ?? {
    total_tenants: tenants.length,
    online_count: tenants.filter((t) => t.heartbeat?.status === 'online').length,
    verifying_count: tenants.filter((t) => t.heartbeat?.status === 'verifying').length,
    offline_count: tenants.filter(
      (t) => !t.heartbeat || t.heartbeat.status === 'offline' || t.heartbeat.status === 'unknown',
    ).length,
    active_trials: tenants.filter((t) => t.subscription_status === 'trial').length,
    active_paid_count: tenants.filter((t) => t.subscription_status === 'active').length,
    past_due_count: tenants.filter((t) => t.subscription_status === 'past_due').length,
    suspended_count: tenants.filter((t) => t.subscription_status === 'suspended').length,
  };

  return { summary, tenants };
}

export async function createTenant(
  config: AdminClientConfig,
  payload: CreateTenantPayload,
): Promise<AdminTenantItem> {
  return requestJson<AdminTenantItem>(
    config.baseUrl,
    '/v1/admin/tenants',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
}

export async function updateTenantSubscription(
  config: AdminClientConfig,
  tenantId: string,
  payload: UpdateSubscriptionPayload,
): Promise<AdminTenantItem> {
  return requestJson<AdminTenantItem>(
    config.baseUrl,
    `/v1/admin/tenants/${encodeURIComponent(tenantId)}/subscription`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
}

export async function fetchRegexRules(
  config: AdminClientConfig,
): Promise<RegexRulesListResponse> {
  const raw = await requestJson<RegexRulesListResponse | RegexRuleItem[]>(
    config.baseUrl,
    '/v1/admin/regex-rules',
    {},
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
  if (Array.isArray(raw)) {
    const maxVersion = raw.reduce((acc, r) => Math.max(acc, r.version || 0), 0);
    return { version: maxVersion, rules: raw };
  }
  return {
    version: raw.version ?? 0,
    rules: raw.rules ?? [],
    ignore_patterns: raw.ignore_patterns,
  };
}

export async function createRegexRule(
  config: AdminClientConfig,
  payload: CreateRegexRulePayload,
): Promise<RegexRuleItem> {
  return requestJson<RegexRuleItem>(
    config.baseUrl,
    '/v1/admin/regex-rules',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
}

export async function testRegexRule(
  config: AdminClientConfig,
  payload: TestRegexPayload,
): Promise<TestRegexResponse> {
  return requestJson<TestRegexResponse>(
    config.baseUrl,
    '/v1/admin/regex-rules/test',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
}

export interface AuditLogsFilter {
  tenant_id?: string;
  action?: string;
  limit?: number;
  offset?: number;
}

export async function fetchAuditLogs(
  config: AdminClientConfig,
  filter: AuditLogsFilter = {},
): Promise<AuditLogsResponse> {
  const params = new URLSearchParams();
  if (filter.tenant_id) params.set('tenant_id', filter.tenant_id);
  if (filter.action) params.set('action', filter.action);
  if (typeof filter.limit === 'number') params.set('limit', String(filter.limit));
  if (typeof filter.offset === 'number') params.set('offset', String(filter.offset));

  const qs = params.toString();
  const raw = await requestJson<AuditLogsResponse | AuditLogItem[]>(
    config.baseUrl,
    `/v1/admin/audit-logs${qs ? `?${qs}` : ''}`,
    {},
    { adminKey: config.adminKey, bearerToken: config.bearerToken },
  );
  if (Array.isArray(raw)) {
    return { items: raw, total: raw.length };
  }
  return {
    items: raw.items ?? [],
    total: raw.total,
  };
}
