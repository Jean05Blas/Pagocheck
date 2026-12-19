export type TenantStatus = 'onboarding' | 'trial' | 'active' | 'past_due' | 'suspended';
export type DeviceRole = 'owner_listener' | 'worker_speaker' | 'owner_web';
export type TokenRole = DeviceRole | 'admin_web';
export type PaymentStatus =
  | 'confirmed'
  | 'suppressed_expired'
  | 'suppressed_schedule'
  | 'summary_ignored';
export type HeartbeatStatus = 'online' | 'verifying' | 'offline' | 'listener_down' | 'unknown';

export interface ActiveHoursSettings {
  enabled: boolean;
  days: number[]; // 1 (Mon) .. 7 (Sun)
  start_hhmm: string; // e.g. "07:00"
  end_hhmm: string; // e.g. "22:00"
}

export interface TenantSettings {
  active_hours: ActiveHoursSettings;
  show_security_code: boolean;
  quick_pause_until: string | null;
}

export interface Tenant {
  id: string;
  business_name: string;
  doc_number: string | null;
  owner_phone: string;
  status: TenantStatus;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  settings: TenantSettings;
  created_at: string;
  updated_at: string;
}

export interface Branch {
  id: string;
  tenant_id: string;
  name: string;
  timezone: string;
  is_default: boolean;
  created_at: string;
}

export interface Register {
  id: string;
  tenant_id: string;
  branch_id: string;
  name: string;
  is_default: boolean;
  created_at: string;
}

export interface User {
  id: string;
  tenant_id: string;
  role: 'owner' | 'manager';
  phone: string;
  email: string | null;
  firebase_uid: string | null;
  auth_provider: string;
  display_name: string | null;
  pin_hash: string;
  is_superadmin: boolean;
  status: 'active' | 'disabled';
  created_at: string;
}

export interface WebSession {
  id: string;
  tenant_id: string;
  branch_id: string;
  register_id: string;
  user_id: string;
  refresh_token_hash: string | null;
  is_revoked: boolean;
  revoked_at: string | null;
  last_seen_at: string | null;
  created_at: string;
}

export interface Device {
  id: string;
  tenant_id: string;
  branch_id: string;
  register_id: string;
  role: DeviceRole;
  device_name: string;
  alias: string | null;
  android_id_hash: string;
  device_secret_enc: string | null;
  refresh_token_hash: string | null;
  fcm_token: string | null;
  app_version: string | null;
  os_info: string | null;
  last_seen_at: string | null;
  is_muted: boolean;
  muted_until: string | null;
  is_paused: boolean;
  paused_until: string | null;
  is_revoked: boolean;
  revoked_at: string | null;
  created_at: string;
}

export interface PairingCode {
  id: string;
  tenant_id: string;
  branch_id: string;
  register_id: string;
  code_hash: string;
  created_by_device_id: string | null;
  created_by_user_id?: string | null;
  expires_at: string;
  max_uses: number;
  used_at: string | null;
  used_by_device_id: string | null;
  created_at: string;
}

export interface Payment {
  id: string;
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
  status: PaymentStatus;
  created_at: string;
}

export interface AllowedPackage {
  package_name: string;
  provider: string;
  cert_sha256s: string[];
}

export interface RegexRule {
  id: string;
  version: number;
  provider: string;
  package_name: string;
  pattern: string;
  groups_map: Record<string, string | number>;
  priority: number;
  min_app_version?: string;
  is_active: boolean;
  created_at: string;
}

export interface Subscription {
  id: string;
  tenant_id: string;
  plan_code: string;
  status: 'trialing' | 'active' | 'past_due' | 'expired' | 'canceled';
  period_start: string;
  period_end: string;
  grace_until: string | null;
  payment_method: string;
  external_ref: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: number;
  tenant_id: string | null;
  business_name?: string | null;
  actor_type: string;
  actor_id: string;
  action: string;
  metadata: Record<string, unknown>;
  ip: string | null;
  created_at: string;
}

export interface HeartbeatSnapshot {
  device_id: string;
  tenant_id: string;
  register_id: string;
  role: DeviceRole;
  battery_pct: number;
  network_type: string;
  nls_connected: boolean;
  volume_zero?: boolean;
  bt_connected?: boolean;
  last_seen_at: string;
  last_seen_ms: number;
}

export interface JwtClaims {
  sub: string; // device_id, web_session_id, or admin uid
  tid: string; // tenant_id
  bid: string; // branch_id
  rid: string; // register_id
  role: TokenRole;
  uid?: string; // user_id for owner_web
  email?: string;
  sid?: boolean; // is_superadmin
  adm?: boolean; // admin_unlock short-lived authorization
  jti: string;
}

export type RealtimeEventType =
  | 'payment.new'
  | 'payment.grouped_summary'
  | 'owner.status'
  | 'subscription.status'
  | 'device.settings'
  | 'device.revoked';

export interface RealtimeMessage {
  type: RealtimeEventType;
  event_id?: string;
  emitted_at?: number;
  data: Record<string, unknown>;
}
