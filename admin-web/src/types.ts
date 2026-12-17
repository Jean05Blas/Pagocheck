export type HeartbeatState = 'online' | 'verifying' | 'offline' | 'unknown';

export type SubscriptionStatus =
  | 'onboarding'
  | 'trial'
  | 'active'
  | 'past_due'
  | 'suspended';

export type PaymentProvider =
  | 'yape'
  | 'plin_bcp'
  | 'plin_ibk'
  | 'plin_bbva'
  | 'plin_scotia'
  | 'plin_banbif'
  | 'plin_other';

export interface ActiveHoursSettings {
  enabled: boolean;
  days: number[]; // 1 (Lun) .. 7 (Dom)
  start_hhmm: string;
  end_hhmm: string;
}

export interface TenantSettings {
  active_hours: ActiveHoursSettings;
  show_security_code: boolean;
  quick_pause_until: string | null;
}

export interface TenantHeartbeat {
  status: HeartbeatState;
  nls_connected: boolean | null;
  battery_pct: number | null;
  network_type: string | null;
  last_seen_at: string | null;
  seconds_since_seen?: number | null;
}

export interface LastPaymentSummary {
  id: string;
  amount_cents: number;
  currency: string;
  provider: PaymentProvider | string;
  sender_name: string | null;
  occurred_at_ms: number;
  status: string;
}

export interface AdminTenantItem {
  id: string;
  business_name: string;
  owner_phone: string;
  doc_number?: string | null;
  subscription_status: SubscriptionStatus;
  trial_started_at?: string | null;
  trial_ends_at: string | null;
  period_end: string | null;
  created_at?: string;
  heartbeat: TenantHeartbeat;
  last_payment: LastPaymentSummary | null;
  active_workers_count?: number;
  worker_count?: number;
}

export interface OverviewSummary {
  total_tenants: number;
  online_count: number;
  verifying_count: number;
  offline_count: number;
  unknown_count?: number;
  active_trials: number;
  active_paid_count?: number;
  past_due_count: number;
  suspended_count: number;
}

export interface OverviewResponse {
  summary: OverviewSummary;
  tenants: AdminTenantItem[];
}

export interface CreateTenantPayload {
  business_name: string;
  owner_phone: string;
  pin: string;
  doc_number?: string;
}

export type SubscriptionAction = 'extend' | 'activate' | 'suspend' | 'reactivate';

export interface UpdateSubscriptionPayload {
  action: SubscriptionAction;
  days?: number;
  payment_ref?: string;
  plan_code?: string;
  notes?: string;
}

export interface RegexGroupsMap {
  amount?: number | string;
  sender?: number | string;
  security_code?: number | string;
  [key: string]: number | string | undefined;
}

export interface RegexRuleItem {
  id: string;
  version: number;
  provider: PaymentProvider | string;
  package_name: string;
  pattern: string;
  groups_map: RegexGroupsMap;
  priority: number;
  is_active: boolean;
  min_app_version?: string | null;
  created_at?: string;
}

export interface RegexRulesListResponse {
  version: number;
  rules: RegexRuleItem[];
  ignore_patterns?: string[];
}

export interface CreateRegexRulePayload {
  provider: PaymentProvider | string;
  package_name: string;
  pattern: string;
  groups_map: RegexGroupsMap;
  priority: number;
  is_active?: boolean;
}

export interface TestRegexPayload {
  pattern: string;
  groups_map?: RegexGroupsMap;
  provider?: PaymentProvider | string;
  text: string;
  title?: string;
}

export interface TestRegexResponse {
  matched: boolean;
  amount_cents?: number | null;
  sender_name?: string | null;
  security_code?: string | null;
  is_grouped_summary?: boolean;
  groups?: Record<string, string | null>;
  error?: string;
}

export interface AuditLogItem {
  id: string | number;
  tenant_id: string | null;
  business_name?: string | null;
  actor_type: string;
  actor_id: string | null;
  action: string;
  metadata: Record<string, unknown> | null;
  ip?: string | null;
  created_at: string;
}

export interface AuditLogsResponse {
  items: AuditLogItem[];
  total?: number;
}

// --- Owner Web & Worker Caja Types ---

export interface OwnerWebLoginPayload {
  owner_phone: string;
  pin: string;
}

export interface OwnerWebLoginResponse {
  tenant_id: string;
  branch_id: string;
  register_id: string;
  business_name: string;
  is_superadmin: boolean;
  settings?: TenantSettings;
  access_token: string;
  refresh_token: string;
}

export interface AdminUnlockResponse {
  admin_authorized: boolean;
  admin_token: string;
}

export interface OwnerPaymentItem {
  id: string;
  provider: PaymentProvider | string;
  amount_cents: number;
  currency: string;
  sender_name: string;
  security_code?: string | null;
  occurred_at_ms: number;
  status: string;
  is_grouped_summary: boolean;
}

export interface OwnerSummaryResponse {
  today_cents: number;
  yesterday_cents: number;
  last_7_days_cents: number;
  trial_ends_at: string | null;
  subscription_status: SubscriptionStatus;
  settings?: TenantSettings;
  recent_payments: OwnerPaymentItem[];
}

export interface DeviceItem {
  id: string;
  role: 'owner_listener' | 'worker_speaker' | string;
  device_name: string;
  last_seen_at: string | null;
  is_revoked: boolean;
  revoked_at: string | null;
  created_at: string;
}

export interface PairingCodeResponse {
  code: string;
  qr_payload: string;
  expires_at: string;
}

export interface PatchSettingsPayload {
  pin: string;
  active_hours?: ActiveHoursSettings;
  show_security_code?: boolean;
  quick_pause_until?: string | null;
}

export interface WorkerPairPayload {
  code: string;
  device_name: string;
  android_id_hash: string;
}

export interface WorkerPairResponse {
  tenant_id: string;
  branch_id: string;
  register_id: string;
  device_id: string;
  access_token: string;
  refresh_token: string;
  business_name: string;
}

export interface WorkerPaymentItem {
  id: string;
  provider: PaymentProvider | string;
  amount_cents: number;
  currency: string;
  sender_name: string;
  security_code?: string | null;
  occurred_at_ms: number;
  is_grouped_summary: boolean;
}

export interface RealtimeMessage {
  type:
    | 'payment.new'
    | 'payment.grouped_summary'
    | 'owner.status'
    | 'subscription.status'
    | 'device.revoked';
  event_id?: string;
  emitted_at?: number;
  data: Record<string, unknown>;
}
