import type {
  AdminTenantItem,
  AdminUnlockResponse,
  AuditLogItem,
  AuditLogsResponse,
  CreateRegexRulePayload,
  CreateTenantPayload,
  DeviceItem,
  OverviewResponse,
  OwnerSummaryResponse,
  OwnerWebLoginPayload,
  OwnerWebLoginResponse,
  PairingCodeResponse,
  PatchSettingsPayload,
  RegexRuleItem,
  RegexRulesListResponse,
  TenantSettings,
  TestRegexPayload,
  TestRegexResponse,
  UpdateSubscriptionPayload,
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
  } catch (err) {
    throw new ApiError(
      err instanceof Error
        ? `No se pudo conectar al servidor (${err.message})`
        : 'No se pudo conectar al backend',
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
          (body as { error?: string }).error
        : typeof body === 'string' && body
          ? body
          : null;

    throw new ApiError(serverMsg || `Error HTTP ${res.status} en ${path}`, res.status, body);
  }

  return body as T;
}

// --- Health ---

export async function checkHealthReady(baseUrl: string): Promise<{ ok: boolean; status: string }> {
  return requestJson<{ ok: boolean; status: string }>(baseUrl, '/health/ready');
}

// --- Auth ---

export async function ownerWebLogin(
  baseUrl: string,
  payload: OwnerWebLoginPayload,
): Promise<OwnerWebLoginResponse> {
  return requestJson<OwnerWebLoginResponse>(baseUrl, '/v1/auth/owner/web-login', {
    method: 'POST',
    body: JSON.stringify(payload),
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

export async function unlockAdminAccess(
  baseUrl: string,
  bearerToken: string,
  adminKey: string,
): Promise<AdminUnlockResponse> {
  return requestJson<AdminUnlockResponse>(
    baseUrl,
    '/v1/auth/admin/unlock',
    {
      method: 'POST',
      body: JSON.stringify({ admin_key: adminKey }),
    },
    { bearerToken },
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
): Promise<{ items: WorkerPaymentItem[] }> {
  return requestJson<{ items: WorkerPaymentItem[] }>(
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
    offline_count: tenants.filter((t) => !t.heartbeat || t.heartbeat.status === 'offline' || t.heartbeat.status === 'unknown').length,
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
