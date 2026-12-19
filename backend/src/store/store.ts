import type {
  AllowedPackage,
  AuditLog,
  Branch,
  Device,
  HeartbeatSnapshot,
  HeartbeatStatus,
  Payment,
  PaymentStatus,
  PairingCode,
  RealtimeMessage,
  RegexRule,
  Register,
  Subscription,
  Tenant,
  TenantSettings,
  TenantStatus,
  User,
  WebSession
} from '../types.js';

export interface RegisterOwnerInput {
  business_name: string;
  owner_phone: string;
  pin_hash: string;
  email?: string | null;
  firebase_uid?: string | null;
  auth_provider?: string;
  display_name?: string | null;
  is_superadmin?: boolean;
  device_name: string;
  android_id_hash: string;
  device_secret_enc: string;
  refresh_token_hash: string;
}

export interface RegisterOwnerFirebaseInput {
  email: string | null;
  firebase_uid: string;
  auth_provider: string;
  display_name: string | null;
  business_name: string;
  owner_phone: string;
  pin_hash: string;
  is_superadmin: boolean;
  client_type: 'android' | 'web';
  device_name?: string;
  android_id_hash?: string;
  device_secret_enc?: string;
  refresh_token_hash: string;
}

export interface RegisterOwnerFirebaseResult {
  tenant: Tenant;
  branch: Branch;
  register: Register;
  user: User;
  device?: Device;
  web_session?: WebSession;
}

export interface ReconnectOwnerListenerInput {
  tenant_id: string;
  branch_id: string;
  register_id: string;
  device_name: string;
  android_id_hash: string;
  device_secret_enc: string;
  refresh_token_hash: string;
  replace_listener?: boolean;
}

export interface PatchDeviceControlsInput {
  alias?: string | null;
  is_muted?: boolean;
  muted_until?: string | null;
  is_paused?: boolean;
  paused_until?: string | null;
}

export interface RegisterOwnerResult {
  tenant: Tenant;
  branch: Branch;
  register: Register;
  user: User;
  device: Device;
}

export interface CreateTenantAdminInput {
  business_name: string;
  owner_phone: string;
  doc_number?: string | null;
  pin_hash?: string;
  status?: TenantStatus;
}

export interface ConsumePairingInput {
  code_hash: string;
  device_name: string;
  android_id_hash: string;
  refresh_token_hash: string;
  max_workers: number;
}

export type ConsumePairingResult =
  | { status: 'ok'; tenant: Tenant; device: Device }
  | { status: 'invalid' | 'expired' | 'used' | 'max_workers_reached' };

export interface IngestPaymentInput {
  tenant_id: string;
  branch_id: string;
  register_id: string;
  source_device_id: string;
  provider: string;
  amount_cents: number;
  currency: string;
  sender_name: string;
  has_security_code: boolean;
  occurred_at_ms: number;
  client_event_id: string;
  notification_key_hash: string;
  text_hash: string;
  content_fingerprint: string;
  is_grouped_summary: boolean;
  trial_days: number;
  now_ms?: number;
}

export interface IngestPaymentResult {
  payment: Payment;
  is_duplicate: boolean;
  duplicate_reason?:
    | 'duplicate_client_event'
    | 'duplicate_notification'
    | 'duplicate_fingerprint'
    | 'duplicate_fingerprint_window';
  relayed: boolean;
  reason?: string;
  trial_just_started: boolean;
  tenant_status: TenantStatus;
  show_security_code: boolean;
}

export interface AdminOverviewTenant {
  id: string;
  business_name: string;
  owner_phone: string;
  subscription_status: TenantStatus;
  trial_ends_at: string | null;
  period_end: string | null;
  active_workers_count: number;
  heartbeat: {
    status: HeartbeatStatus;
    nls_connected: boolean;
    battery_pct: number | null;
    network_type: string | null;
    last_seen_at: string | null;
  };
  last_payment: {
    id: string;
    amount_cents: number;
    currency: string;
    provider: string;
    sender_name: string;
    occurred_at_ms: number;
    status: PaymentStatus;
  } | null;
  created_at: string;
}

export interface AdminOverviewResult {
  summary: {
    total_tenants: number;
    online_count: number;
    verifying_count: number;
    offline_count: number;
    unknown_count: number;
    active_trials: number;
    past_due_count: number;
    suspended_count: number;
  };
  tenants: AdminOverviewTenant[];
}

export interface UpdateSubscriptionInput {
  action: 'extend' | 'activate' | 'suspend' | 'reactivate';
  days?: number;
  payment_ref?: string | null;
  plan_code?: string;
  notes?: string | null;
  grace_hours: number;
}

export interface RegexBundle {
  version: number;
  allowed_packages: AllowedPackage[];
  ignore_patterns: string[];
  rules: RegexRule[];
}

export interface OwnerSummaryResult {
  today_cents: number;
  yesterday_cents: number;
  last_7_days_cents: number;
  trial_ends_at: string | null;
  subscription_status: TenantStatus;
  settings: TenantSettings;
  recent_payments: Array<{
    id: string;
    provider: string;
    amount_cents: number;
    currency: string;
    sender_name: string;
    security_code?: string | null;
    occurred_at_ms: number;
    status: PaymentStatus;
    is_grouped_summary: boolean;
  }>;
}

export interface WatchdogTransition {
  tenant_id: string;
  register_ids: string[];
  previous_status: TenantStatus;
  new_status: TenantStatus;
  reason: 'entered_grace' | 'suspended_night_window';
  grace_until?: string;
}

export interface ReadinessResult {
  ok: boolean;
  storage: 'postgres' | 'memory';
  postgres: 'ok' | 'error' | 'n/a';
  redis: 'ok' | 'error' | 'n/a';
  error?: string;
}

export interface BackendStore {
  init(): Promise<void>;
  close(): Promise<void>;
  checkReady(): Promise<ReadinessResult>;

  registerOwner(input: RegisterOwnerInput): Promise<RegisterOwnerResult>;
  registerOwnerFirebase(input: RegisterOwnerFirebaseInput): Promise<RegisterOwnerFirebaseResult>;
  createTenantAdmin(input: CreateTenantAdminInput): Promise<Tenant>;
  getTenantById(tenantId: string): Promise<Tenant | null>;
  updateTenantSettings(tenantId: string, settings: TenantSettings): Promise<Tenant | null>;
  listTenantsOverview(nowMs?: number): Promise<AdminOverviewResult>;

  getDeviceById(deviceId: string): Promise<Device | null>;
  getDeviceByRefreshTokenHash(refreshTokenHash: string): Promise<Device | null>;
  rotateDeviceRefreshToken(deviceId: string, newRefreshTokenHash: string): Promise<void>;
  listDevicesByTenant(tenantId: string): Promise<Device[]>;
  patchDeviceControls(
    tenantId: string,
    deviceId: string,
    patch: PatchDeviceControlsInput
  ): Promise<Device | null>;
  reconnectOrReplaceOwnerListener(
    input: ReconnectOwnerListenerInput
  ): Promise<{ device: Device; revoked_device_ids: string[] }>;
  revokeDevice(tenantId: string, deviceId: string): Promise<Device | null>;
  isDeviceRevoked(deviceId: string): Promise<boolean>;
  updateDeviceFcmToken(tenantId: string, deviceId: string, fcmToken: string): Promise<void>;
  getActiveWorkersForRegister(tenantId: string, registerId: string): Promise<Device[]>;
  getActiveWorkerFcmTokens(tenantId: string, registerId: string): Promise<string[]>;
  getOwnerUser(tenantId: string): Promise<User | null>;
  findOwnerUserByPhone(phone: string): Promise<{
    user: User;
    tenant: Tenant;
    branch_id: string;
    register_id: string;
  } | null>;
  findOwnerByFirebaseOrEmail(
    firebaseUid: string,
    email: string | null,
    authProvider?: string,
    displayName?: string | null
  ): Promise<{
    user: User;
    tenant: Tenant;
    branch_id: string;
    register_id: string;
  } | null>;
  createWebSession(input: {
    tenant_id: string;
    branch_id: string;
    register_id: string;
    user_id: string;
    refresh_token_hash: string;
  }): Promise<WebSession>;
  getWebSessionByRefreshTokenHash(refreshTokenHash: string): Promise<{
    session: WebSession;
    is_superadmin: boolean;
    email: string | null;
    owner_phone: string | null;
  } | null>;
  rotateWebSessionRefreshToken(sessionId: string, newRefreshTokenHash: string): Promise<void>;
  isWebSessionRevoked(sessionId: string): Promise<boolean>;

  createPairingCode(input: {
    tenant_id: string;
    branch_id: string;
    register_id: string;
    code_hash: string;
    created_by_device_id: string | null;
    created_by_user_id?: string | null;
    expires_at: string;
  }): Promise<PairingCode>;
  consumePairingCodeAndCreateWorker(input: ConsumePairingInput): Promise<ConsumePairingResult>;

  consumeNonce(deviceId: string, nonce: string, ttlSeconds: number): Promise<boolean>;

  getRateLimitCount(key: string): Promise<number>;
  incrementRateLimit(key: string, windowSeconds: number): Promise<number>;
  clearRateLimit(key: string): Promise<void>;

  setEphemeralSecurityCode(paymentId: string, code: string, ttlSeconds?: number): Promise<void>;
  getEphemeralSecurityCode(paymentId: string): Promise<string | null>;

  ingestPayment(input: IngestPaymentInput): Promise<IngestPaymentResult>;
  getWorkerTodayPayments(
    tenantId: string,
    registerId: string,
    sinceTs: number,
    todayStartMs: number
  ): Promise<Payment[]>;
  getOwnerPaymentsSummary(tenantId: string, nowMs?: number): Promise<OwnerSummaryResult>;

  updateSubscriptionAdmin(
    tenantId: string,
    input: UpdateSubscriptionInput
  ): Promise<{ tenant: Tenant; subscription: Subscription } | null>;
  evaluateSubscriptionsWatchdog(nowMs: number, graceHours: number): Promise<WatchdogTransition[]>;

  upsertHeartbeat(hb: HeartbeatSnapshot, ttlSeconds?: number): Promise<void>;
  getDeviceHeartbeats(deviceIds: string[]): Promise<Map<string, HeartbeatSnapshot>>;
  getOwnerHeartbeat(tenantId: string, registerId: string): Promise<HeartbeatSnapshot | null>;
  getAllOwnerHeartbeats(): Promise<HeartbeatSnapshot[]>;

  getRegexBundle(sinceVersion?: number): Promise<RegexBundle>;
  listRegexAdmin(): Promise<RegexBundle>;
  createRegexRule(input: {
    provider: string;
    package_name: string;
    pattern: string;
    groups_map: Record<string, string | number>;
    priority: number;
    is_active?: boolean;
  }): Promise<RegexRule>;

  addAuditLog(entry: {
    tenant_id: string | null;
    actor_type: string;
    actor_id: string;
    action: string;
    metadata?: Record<string, unknown>;
    ip?: string | null;
  }): Promise<void>;
  listAuditLogs(filter: {
    tenant_id?: string;
    action?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: AuditLog[]; total: number }>;

  publishRealtime(channel: string, msg: RealtimeMessage): Promise<void>;
  subscribeRealtime(
    handler: (channel: string, msg: RealtimeMessage) => void
  ): Promise<() => Promise<void>>;
}
