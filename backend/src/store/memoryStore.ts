import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  AllowedPackage,
  AuditLog,
  Branch,
  Device,
  HeartbeatSnapshot,
  PairingCode,
  Payment,
  PaymentStatus,
  RealtimeMessage,
  RegexRule,
  Register,
  Subscription,
  Tenant,
  TenantSettings,
  User,
  WebSession
} from '../types.js';
import {
  checkRelaySchedule,
  computeHeartbeatStatus,
  getLimaLast7DaysStartMs,
  getLimaStartOfDayMs,
  getLimaYesterdayRangeMs,
  isInLimaNightSuspensionWindow
} from '../utils/time.js';
import type {
  AdminOverviewResult,
  BackendStore,
  ConsumePairingInput,
  ConsumePairingResult,
  CreateTenantAdminInput,
  IngestPaymentInput,
  IngestPaymentResult,
  OwnerSummaryResult,
  PatchDeviceControlsInput,
  ReadinessResult,
  ReconnectOwnerListenerInput,
  RegexBundle,
  RegisterOwnerFirebaseInput,
  RegisterOwnerFirebaseResult,
  RegisterOwnerInput,
  RegisterOwnerResult,
  UpdateSubscriptionInput,
  WatchdogTransition
} from './store.js';

const DEFAULT_SETTINGS: TenantSettings = {
  active_hours: {
    enabled: false,
    days: [1, 2, 3, 4, 5, 6, 7],
    start_hhmm: '07:00',
    end_hhmm: '22:00'
  },
  show_security_code: false,
  quick_pause_until: null
};

const SEED_ALLOWED_PACKAGES: AllowedPackage[] = [
  { package_name: 'com.bcp.innovacxion.yapeapp', provider: 'yape', cert_sha256s: [] },
  { package_name: 'com.bcp.bank.bcp', provider: 'plin_bcp', cert_sha256s: [] },
  { package_name: 'pe.com.interbank', provider: 'plin_ibk', cert_sha256s: [] },
  { package_name: 'com.bbva.nxt_peru', provider: 'plin_bbva', cert_sha256s: [] },
  { package_name: 'pe.com.scotiabank.blpm.android.client', provider: 'plin_scotia', cert_sha256s: [] },
  {
    package_name: 'pe.com.banBifBanking.icBanking.androidUI',
    provider: 'plin_banbif',
    cert_sha256s: []
  }
];

const SEED_IGNORE_PATTERNS: string[] = [
  '(?i)\\b(enviaste|yapeaste|plineaste|pagaste|transferiste|retiraste|recargaste|promoci[oó]n|descuento|sorteo)\\b'
];

function createSeedRules(): RegexRule[] {
  const now = new Date().toISOString();
  return [
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'yape',
      package_name: 'com.bcp.innovacxion.yapeapp',
      pattern:
        '(?i)^(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*(?P<amount>[0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?).*?c[oó]d\\.?\\s*(?:de\\s*)?seguridad\\s*(?:es)?[:\\s]+(?P<security_code>[0-9]{3})',
      groups_map: { sender: 'sender', amount: 'amount', security_code: 'security_code' },
      priority: 5,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'yape',
      package_name: 'com.bcp.innovacxion.yapeapp',
      pattern:
        '(?i)^(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*(?P<amount>[0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)',
      groups_map: { sender: 'sender', amount: 'amount' },
      priority: 10,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'yape',
      package_name: 'com.bcp.innovacxion.yapeapp',
      pattern:
        '(?i)recibiste\\s+(?:un\\s+)?yape\\s+de\\s+(?P<sender>.+?)\\s+por\\s+S/\\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)',
      groups_map: { sender: 'sender', amount: 'amount' },
      priority: 20,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'plin_bcp',
      package_name: 'com.bcp.bank.bcp',
      pattern:
        '(?i)(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+(?:un\\s+)?plin\\s+por\\s+S/\\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)',
      groups_map: { sender: 'sender', amount: 'amount' },
      priority: 30,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'plin_ibk',
      package_name: 'pe.com.interbank',
      pattern:
        '(?i)(?:recibiste\\s+un\\s+plin\\s+de\\s+|(?P<sender>.+?)\\s+te\\s+pline[oó]\\s+)(?:(?P<sender_alt>.+?)\\s+)?por\\s+S/\\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)',
      groups_map: { sender: 'sender', sender_alt: 'sender_alt', amount: 'amount' },
      priority: 40,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'plin_bbva',
      package_name: 'com.bbva.nxt_peru',
      pattern:
        '(?i)(?P<sender>.+?)\\s+te\\s+(?:envi[oó]|transfiri[oó])\\s+(?:un\\s+plin\\s+)?por\\s+S/\\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)',
      groups_map: { sender: 'sender', amount: 'amount' },
      priority: 50,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'plin_scotia',
      package_name: 'pe.com.scotiabank.blpm.android.client',
      pattern:
        '(?i)(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+S/\\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)\\s+(?:v[ií]a\\s+|por\\s+)?plin',
      groups_map: { sender: 'sender', amount: 'amount' },
      priority: 60,
      is_active: true,
      created_at: now
    },
    {
      id: crypto.randomUUID(),
      version: 1,
      provider: 'plin_banbif',
      package_name: 'pe.com.banBifBanking.icBanking.androidUI',
      pattern:
        '(?i)(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+(?:un\\s+)?plin\\s+(?:de|por)\\s+S/\\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)',
      groups_map: { sender: 'sender', amount: 'amount' },
      priority: 70,
      is_active: true,
      created_at: now
    }
  ];
}

export class MemoryStore implements BackendStore {
  private tenants = new Map<string, Tenant>();
  private branches = new Map<string, Branch>();
  private registers = new Map<string, Register>();
  private users = new Map<string, User>();
  private devices = new Map<string, Device>();
  private webSessions = new Map<string, WebSession>();
  private pairingCodes = new Map<string, PairingCode>();
  private payments: Payment[] = [];
  private subscriptions = new Map<string, Subscription[]>();
  private regexRules: RegexRule[] = createSeedRules();
  private allowedPackages: AllowedPackage[] = [...SEED_ALLOWED_PACKAGES];
  private ignorePatterns: string[] = [...SEED_IGNORE_PATTERNS];
  private auditLogs: AuditLog[] = [];
  private nextAuditId = 1;

  // Ephemeral Redis-equivalent maps with expiration
  private nonces = new Map<string, number>();
  private rateLimits = new Map<string, { count: number; expiresAt: number }>();
  private revokedDevices = new Set<string>();
  private ephemeralSecCodes = new Map<string, { code: string; expiresAt: number }>();
  private heartbeats = new Map<string, { hb: HeartbeatSnapshot; expiresAt: number }>();
  private deviceHeartbeats = new Map<string, { hb: HeartbeatSnapshot; expiresAt: number }>();
  private fingerprintCache = new Map<string, { occurredAtMs: number; expiresAt: number }>();
  private emitter = new EventEmitter();

  async init(): Promise<void> {}
  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
  async checkReady(): Promise<ReadinessResult> {
    return { ok: true, storage: 'memory', postgres: 'n/a', redis: 'n/a' };
  }

  async registerOwner(input: RegisterOwnerInput): Promise<RegisterOwnerResult> {
    for (const t of this.tenants.values()) {
      if (t.owner_phone === input.owner_phone) {
        const err = new Error('El número de teléfono ya se encuentra registrado') as Error & {
          statusCode?: number;
        };
        err.statusCode = 409;
        throw err;
      }
    }

    const now = new Date().toISOString();
    const tenantId = crypto.randomUUID();
    const branchId = crypto.randomUUID();
    const registerId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const deviceId = crypto.randomUUID();

    const tenant: Tenant = {
      id: tenantId,
      business_name: input.business_name,
      doc_number: null,
      owner_phone: input.owner_phone,
      status: 'onboarding',
      trial_started_at: null,
      trial_ends_at: null,
      settings: structuredClone(DEFAULT_SETTINGS),
      created_at: now,
      updated_at: now
    };
    const branch: Branch = {
      id: branchId,
      tenant_id: tenantId,
      name: 'Principal',
      timezone: 'America/Lima',
      is_default: true,
      created_at: now
    };
    const register: Register = {
      id: registerId,
      tenant_id: tenantId,
      branch_id: branchId,
      name: 'Caja 1',
      is_default: true,
      created_at: now
    };
    const user: User = {
      id: userId,
      tenant_id: tenantId,
      role: 'owner',
      phone: input.owner_phone,
      email: input.email ?? null,
      firebase_uid: input.firebase_uid ?? null,
      auth_provider: input.auth_provider ?? 'legacy_phone',
      display_name: input.display_name ?? null,
      pin_hash: input.pin_hash,
      is_superadmin: Boolean(input.is_superadmin),
      status: 'active',
      created_at: now
    };
    const device: Device = {
      id: deviceId,
      tenant_id: tenantId,
      branch_id: branchId,
      register_id: registerId,
      role: 'owner_listener',
      device_name: input.device_name,
      alias: null,
      android_id_hash: input.android_id_hash,
      device_secret_enc: input.device_secret_enc,
      refresh_token_hash: input.refresh_token_hash,
      fcm_token: null,
      app_version: null,
      os_info: null,
      last_seen_at: now,
      is_muted: false,
      muted_until: null,
      is_paused: false,
      paused_until: null,
      is_revoked: false,
      revoked_at: null,
      created_at: now
    };

    this.tenants.set(tenantId, tenant);
    this.branches.set(branchId, branch);
    this.registers.set(registerId, register);
    this.users.set(userId, user);
    this.devices.set(deviceId, device);

    return { tenant, branch, register, user, device };
  }

  async registerOwnerFirebase(
    input: RegisterOwnerFirebaseInput
  ): Promise<RegisterOwnerFirebaseResult> {
    for (const t of this.tenants.values()) {
      if (t.owner_phone === input.owner_phone) {
        const err = new Error('Este número de celular ya está registrado') as Error & {
          statusCode?: number;
        };
        err.statusCode = 409;
        throw err;
      }
    }
    for (const u of this.users.values()) {
      if (u.firebase_uid === input.firebase_uid) {
        const err = new Error('Esta cuenta ya tiene un negocio registrado') as Error & {
          statusCode?: number;
        };
        err.statusCode = 409;
        throw err;
      }
      if (input.email && u.email && u.email.toLowerCase() === input.email.toLowerCase()) {
        const err = new Error('Este correo ya tiene un negocio registrado') as Error & {
          statusCode?: number;
        };
        err.statusCode = 409;
        throw err;
      }
    }

    const now = new Date().toISOString();
    const tenantId = crypto.randomUUID();
    const branchId = crypto.randomUUID();
    const registerId = crypto.randomUUID();
    const userId = crypto.randomUUID();

    const tenant: Tenant = {
      id: tenantId,
      business_name: input.business_name,
      doc_number: null,
      owner_phone: input.owner_phone,
      status: 'onboarding',
      trial_started_at: null,
      trial_ends_at: null,
      settings: structuredClone(DEFAULT_SETTINGS),
      created_at: now,
      updated_at: now
    };
    const branch: Branch = {
      id: branchId,
      tenant_id: tenantId,
      name: 'Principal',
      timezone: 'America/Lima',
      is_default: true,
      created_at: now
    };
    const register: Register = {
      id: registerId,
      tenant_id: tenantId,
      branch_id: branchId,
      name: 'Caja 1',
      is_default: true,
      created_at: now
    };
    const user: User = {
      id: userId,
      tenant_id: tenantId,
      role: 'owner',
      phone: input.owner_phone,
      email: input.email,
      firebase_uid: input.firebase_uid,
      auth_provider: input.auth_provider,
      display_name: input.display_name,
      pin_hash: input.pin_hash,
      is_superadmin: input.is_superadmin,
      status: 'active',
      created_at: now
    };

    this.tenants.set(tenantId, tenant);
    this.branches.set(branchId, branch);
    this.registers.set(registerId, register);
    this.users.set(userId, user);

    if (input.client_type === 'android') {
      const deviceId = crypto.randomUUID();
      const device: Device = {
        id: deviceId,
        tenant_id: tenantId,
        branch_id: branchId,
        register_id: registerId,
        role: 'owner_listener',
        device_name: input.device_name ?? 'Android Dueño',
        alias: null,
        android_id_hash: input.android_id_hash ?? crypto.randomUUID(),
        device_secret_enc: input.device_secret_enc ?? null,
        refresh_token_hash: input.refresh_token_hash,
        fcm_token: null,
        app_version: null,
        os_info: null,
        last_seen_at: now,
        is_muted: false,
        muted_until: null,
        is_paused: false,
        paused_until: null,
        is_revoked: false,
        revoked_at: null,
        created_at: now
      };
      this.devices.set(deviceId, device);
      return { tenant, branch, register, user, device };
    }

    const session = await this.createWebSession({
      tenant_id: tenantId,
      branch_id: branchId,
      register_id: registerId,
      user_id: userId,
      refresh_token_hash: input.refresh_token_hash
    });
    return { tenant, branch, register, user, web_session: session };
  }

  async createTenantAdmin(input: CreateTenantAdminInput): Promise<Tenant> {
    for (const t of this.tenants.values()) {
      if (t.owner_phone === input.owner_phone) {
        const err = new Error('owner_phone already exists') as Error & { statusCode?: number };
        err.statusCode = 409;
        throw err;
      }
    }
    const now = new Date().toISOString();
    const tenantId = crypto.randomUUID();
    const branchId = crypto.randomUUID();
    const registerId = crypto.randomUUID();

    const tenant: Tenant = {
      id: tenantId,
      business_name: input.business_name,
      doc_number: input.doc_number ?? null,
      owner_phone: input.owner_phone,
      status: input.status ?? 'onboarding',
      trial_started_at: null,
      trial_ends_at: null,
      settings: structuredClone(DEFAULT_SETTINGS),
      created_at: now,
      updated_at: now
    };
    this.tenants.set(tenantId, tenant);
    this.branches.set(branchId, {
      id: branchId,
      tenant_id: tenantId,
      name: 'Principal',
      timezone: 'America/Lima',
      is_default: true,
      created_at: now
    });
    this.registers.set(registerId, {
      id: registerId,
      tenant_id: tenantId,
      branch_id: branchId,
      name: 'Caja 1',
      is_default: true,
      created_at: now
    });

    if (input.pin_hash) {
      const userId = crypto.randomUUID();
      this.users.set(userId, {
        id: userId,
        tenant_id: tenantId,
        role: 'owner',
        phone: input.owner_phone,
        email: null,
        firebase_uid: null,
        auth_provider: 'admin_created',
        display_name: null,
        pin_hash: input.pin_hash,
        is_superadmin: false,
        status: 'active',
        created_at: now
      });
    }

    return tenant;
  }

  async getTenantById(tenantId: string): Promise<Tenant | null> {
    return this.tenants.get(tenantId) ?? null;
  }

  async updateTenantSettings(tenantId: string, settings: TenantSettings): Promise<Tenant | null> {
    const t = this.tenants.get(tenantId);
    if (!t) return null;
    t.settings = structuredClone(settings);
    t.updated_at = new Date().toISOString();
    return t;
  }

  async listTenantsOverview(nowMs = Date.now()): Promise<AdminOverviewResult> {
    const tenantsList = Array.from(this.tenants.values()).sort((a, b) =>
      b.created_at.localeCompare(a.created_at)
    );

    let online_count = 0;
    let verifying_count = 0;
    let offline_count = 0;
    let unknown_count = 0;
    let active_trials = 0;
    let past_due_count = 0;
    let suspended_count = 0;

    const resultTenants = tenantsList.map((tenant) => {
      const reg = Array.from(this.registers.values()).find(
        (r) => r.tenant_id === tenant.id && r.is_default
      );
      const hbEntry = reg ? this.heartbeats.get(`${tenant.id}:${reg.id}`) : undefined;
      const hb = hbEntry && hbEntry.expiresAt > nowMs ? hbEntry.hb : null;
      const hbStatus = computeHeartbeatStatus(hb, nowMs);

      if (hbStatus === 'online') online_count++;
      else if (hbStatus === 'verifying') verifying_count++;
      else {
        offline_count++;
        if (hbStatus === 'unknown') unknown_count++;
      }

      if (tenant.status === 'trial') active_trials++;
      if (tenant.status === 'past_due') past_due_count++;
      if (tenant.status === 'suspended') suspended_count++;

      const activeWorkersCount = Array.from(this.devices.values()).filter(
        (d) => d.tenant_id === tenant.id && d.role === 'worker_speaker' && !d.is_revoked
      ).length;

      const subs = this.subscriptions.get(tenant.id) ?? [];
      const latestSub = subs.length > 0 ? subs[subs.length - 1] : null;

      const tenantPayments = this.payments
        .filter((p) => p.tenant_id === tenant.id && !p.is_grouped_summary)
        .sort((a, b) => b.occurred_at_ms - a.occurred_at_ms);
      const lp = tenantPayments[0] ?? null;

      return {
        id: tenant.id,
        business_name: tenant.business_name,
        owner_phone: tenant.owner_phone,
        subscription_status: tenant.status,
        trial_ends_at: tenant.trial_ends_at,
        period_end: latestSub ? latestSub.period_end : tenant.trial_ends_at,
        active_workers_count: activeWorkersCount,
        heartbeat: {
          status: hbStatus,
          nls_connected: hb ? hb.nls_connected : false,
          battery_pct: hb ? hb.battery_pct : null,
          network_type: hb ? hb.network_type : null,
          last_seen_at: hb ? hb.last_seen_at : null
        },
        last_payment: lp
          ? {
              id: lp.id,
              amount_cents: lp.amount_cents,
              currency: lp.currency,
              provider: lp.provider,
              sender_name: lp.sender_name,
              occurred_at_ms: lp.occurred_at_ms,
              status: lp.status
            }
          : null,
        created_at: tenant.created_at
      };
    });

    return {
      summary: {
        total_tenants: tenantsList.length,
        online_count,
        verifying_count,
        offline_count,
        unknown_count,
        active_trials,
        past_due_count,
        suspended_count
      },
      tenants: resultTenants
    };
  }

  async getDeviceById(deviceId: string): Promise<Device | null> {
    return this.devices.get(deviceId) ?? null;
  }

  async getDeviceByRefreshTokenHash(refreshTokenHash: string): Promise<Device | null> {
    for (const d of this.devices.values()) {
      if (d.refresh_token_hash === refreshTokenHash) return d;
    }
    return null;
  }

  async rotateDeviceRefreshToken(deviceId: string, newRefreshTokenHash: string): Promise<void> {
    const d = this.devices.get(deviceId);
    if (d) {
      d.refresh_token_hash = newRefreshTokenHash;
    }
  }

  async listDevicesByTenant(tenantId: string): Promise<Device[]> {
    return Array.from(this.devices.values())
      .filter((d) => d.tenant_id === tenantId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async patchDeviceControls(
    tenantId: string,
    deviceId: string,
    patch: PatchDeviceControlsInput
  ): Promise<Device | null> {
    const d = this.devices.get(deviceId);
    if (!d || d.tenant_id !== tenantId || d.is_revoked) return null;
    if (patch.alias !== undefined) d.alias = patch.alias;
    if (patch.is_muted !== undefined) d.is_muted = patch.is_muted;
    if (patch.muted_until !== undefined) d.muted_until = patch.muted_until;
    if (patch.is_paused !== undefined) d.is_paused = patch.is_paused;
    if (patch.paused_until !== undefined) d.paused_until = patch.paused_until;
    return d;
  }

  async reconnectOrReplaceOwnerListener(
    input: ReconnectOwnerListenerInput
  ): Promise<{ device: Device; revoked_device_ids: string[] }> {
    const now = new Date().toISOString();
    const existingListeners = Array.from(this.devices.values()).filter(
      (d) =>
        d.tenant_id === input.tenant_id &&
        d.role === 'owner_listener' &&
        !d.is_revoked
    );

    const sameDevice = !input.replace_listener
      ? existingListeners.find((d) => d.android_id_hash === input.android_id_hash)
      : undefined;

    if (sameDevice) {
      sameDevice.device_name = input.device_name;
      sameDevice.device_secret_enc = input.device_secret_enc;
      sameDevice.refresh_token_hash = input.refresh_token_hash;
      sameDevice.last_seen_at = now;
      return { device: sameDevice, revoked_device_ids: [] };
    }

    const revokedIds: string[] = [];
    for (const old of existingListeners) {
      old.is_revoked = true;
      old.revoked_at = now;
      this.revokedDevices.add(old.id);
      revokedIds.push(old.id);
    }

    const deviceId = crypto.randomUUID();
    const device: Device = {
      id: deviceId,
      tenant_id: input.tenant_id,
      branch_id: input.branch_id,
      register_id: input.register_id,
      role: 'owner_listener',
      device_name: input.device_name,
      alias: null,
      android_id_hash: input.android_id_hash,
      device_secret_enc: input.device_secret_enc,
      refresh_token_hash: input.refresh_token_hash,
      fcm_token: null,
      app_version: null,
      os_info: null,
      last_seen_at: now,
      is_muted: false,
      muted_until: null,
      is_paused: false,
      paused_until: null,
      is_revoked: false,
      revoked_at: null,
      created_at: now
    };
    this.devices.set(deviceId, device);
    return { device, revoked_device_ids: revokedIds };
  }

  async revokeDevice(tenantId: string, deviceId: string): Promise<Device | null> {
    const d = this.devices.get(deviceId);
    if (!d || d.tenant_id !== tenantId) return null;
    d.is_revoked = true;
    d.revoked_at = new Date().toISOString();
    this.revokedDevices.add(deviceId);
    return d;
  }

  async isDeviceRevoked(deviceId: string): Promise<boolean> {
    if (this.revokedDevices.has(deviceId)) return true;
    const d = this.devices.get(deviceId);
    return d ? d.is_revoked : true;
  }

  async updateDeviceFcmToken(
    tenantId: string,
    deviceId: string,
    fcmToken: string
  ): Promise<void> {
    const d = this.devices.get(deviceId);
    if (d && d.tenant_id === tenantId) {
      d.fcm_token = fcmToken;
    }
  }

  async getActiveWorkersForRegister(tenantId: string, registerId: string): Promise<Device[]> {
    return Array.from(this.devices.values()).filter(
      (d) =>
        d.tenant_id === tenantId &&
        d.register_id === registerId &&
        d.role === 'worker_speaker' &&
        !d.is_revoked
    );
  }

  async getActiveWorkerFcmTokens(tenantId: string, registerId: string): Promise<string[]> {
    return Array.from(this.devices.values())
      .filter(
        (d) =>
          d.tenant_id === tenantId &&
          d.register_id === registerId &&
          d.role === 'worker_speaker' &&
          !d.is_revoked &&
          Boolean(d.fcm_token)
      )
      .map((d) => d.fcm_token as string);
  }

  async getOwnerUser(tenantId: string): Promise<User | null> {
    for (const u of this.users.values()) {
      if (u.tenant_id === tenantId && u.role === 'owner' && u.status === 'active') return u;
    }
    return null;
  }

  async findOwnerUserByPhone(phone: string) {
    for (const u of this.users.values()) {
      if (u.phone === phone && u.role === 'owner' && u.status === 'active') {
        const tenant = this.tenants.get(u.tenant_id);
        if (!tenant) continue;
        const branch = Array.from(this.branches.values()).find(
          (b) => b.tenant_id === tenant.id && b.is_default
        );
        const reg = Array.from(this.registers.values()).find(
          (r) => r.tenant_id === tenant.id && r.is_default
        );
        if (!branch || !reg) continue;
        return { user: u, tenant, branch_id: branch.id, register_id: reg.id };
      }
    }
    return null;
  }

  async findOwnerByFirebaseOrEmail(
    firebaseUid: string,
    email: string | null,
    authProvider?: string,
    displayName?: string | null
  ) {
    let matched: User | null = null;
    for (const u of this.users.values()) {
      if (u.role === 'owner' && u.status === 'active' && u.firebase_uid === firebaseUid) {
        matched = u;
        break;
      }
    }
    if (!matched && email) {
      const lower = email.toLowerCase();
      for (const u of this.users.values()) {
        if (u.role === 'owner' && u.status === 'active' && u.email?.toLowerCase() === lower) {
          matched = u;
          if (!u.firebase_uid) u.firebase_uid = firebaseUid;
          if (authProvider && u.auth_provider === 'legacy_phone') u.auth_provider = authProvider;
          if (displayName && !u.display_name) u.display_name = displayName;
          break;
        }
      }
    }
    if (!matched) return null;
    const tenant = this.tenants.get(matched.tenant_id);
    if (!tenant) return null;
    const branch = Array.from(this.branches.values()).find(
      (b) => b.tenant_id === tenant.id && b.is_default
    );
    const reg = Array.from(this.registers.values()).find(
      (r) => r.tenant_id === tenant.id && r.is_default
    );
    if (!branch || !reg) return null;
    return { user: matched, tenant, branch_id: branch.id, register_id: reg.id };
  }

  async createWebSession(input: {
    tenant_id: string;
    branch_id: string;
    register_id: string;
    user_id: string;
    refresh_token_hash: string;
  }): Promise<WebSession> {
    const now = new Date().toISOString();
    const session: WebSession = {
      id: crypto.randomUUID(),
      tenant_id: input.tenant_id,
      branch_id: input.branch_id,
      register_id: input.register_id,
      user_id: input.user_id,
      refresh_token_hash: input.refresh_token_hash,
      is_revoked: false,
      revoked_at: null,
      last_seen_at: now,
      created_at: now
    };
    this.webSessions.set(session.id, session);
    return session;
  }

  async getWebSessionByRefreshTokenHash(refreshTokenHash: string) {
    for (const s of this.webSessions.values()) {
      if (s.refresh_token_hash === refreshTokenHash) {
        const user = this.users.get(s.user_id);
        return {
          session: s,
          is_superadmin: Boolean(user?.is_superadmin),
          email: user?.email ?? null,
          owner_phone: user?.phone ?? null
        };
      }
    }
    return null;
  }

  async rotateWebSessionRefreshToken(
    sessionId: string,
    newRefreshTokenHash: string
  ): Promise<void> {
    const s = this.webSessions.get(sessionId);
    if (s) {
      s.refresh_token_hash = newRefreshTokenHash;
      s.last_seen_at = new Date().toISOString();
    }
  }

  async isWebSessionRevoked(sessionId: string): Promise<boolean> {
    const s = this.webSessions.get(sessionId);
    return s ? s.is_revoked : true;
  }

  async createPairingCode(input: {
    tenant_id: string;
    branch_id: string;
    register_id: string;
    code_hash: string;
    created_by_device_id: string | null;
    created_by_user_id?: string | null;
    expires_at: string;
  }): Promise<PairingCode> {
    const pc: PairingCode = {
      id: crypto.randomUUID(),
      tenant_id: input.tenant_id,
      branch_id: input.branch_id,
      register_id: input.register_id,
      code_hash: input.code_hash,
      created_by_device_id: input.created_by_device_id,
      created_by_user_id: input.created_by_user_id ?? null,
      expires_at: input.expires_at,
      max_uses: 1,
      used_at: null,
      used_by_device_id: null,
      created_at: new Date().toISOString()
    };
    this.pairingCodes.set(pc.code_hash, pc);
    return pc;
  }

  async consumePairingCodeAndCreateWorker(
    input: ConsumePairingInput
  ): Promise<ConsumePairingResult> {
    const pc = this.pairingCodes.get(input.code_hash);
    if (!pc) return { status: 'invalid' };
    if (pc.used_at) return { status: 'used' };
    if (Date.parse(pc.expires_at) <= Date.now()) return { status: 'expired' };

    const activeWorkers = Array.from(this.devices.values()).filter(
      (d) => d.tenant_id === pc.tenant_id && d.role === 'worker_speaker' && !d.is_revoked
    ).length;
    if (activeWorkers >= input.max_workers) {
      return { status: 'max_workers_reached' };
    }

    const tenant = this.tenants.get(pc.tenant_id);
    if (!tenant) return { status: 'invalid' };

    const now = new Date().toISOString();
    const deviceId = crypto.randomUUID();
    const device: Device = {
      id: deviceId,
      tenant_id: pc.tenant_id,
      branch_id: pc.branch_id,
      register_id: pc.register_id,
      role: 'worker_speaker',
      device_name: input.device_name,
      alias: null,
      android_id_hash: input.android_id_hash,
      device_secret_enc: null,
      refresh_token_hash: input.refresh_token_hash,
      fcm_token: null,
      app_version: null,
      os_info: null,
      last_seen_at: now,
      is_muted: false,
      muted_until: null,
      is_paused: false,
      paused_until: null,
      is_revoked: false,
      revoked_at: null,
      created_at: now
    };

    pc.used_at = now;
    pc.used_by_device_id = deviceId;
    this.devices.set(deviceId, device);

    return { status: 'ok', tenant, device };
  }

  async consumeNonce(deviceId: string, nonce: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    const key = `${deviceId}:${nonce}`;
    const existingExp = this.nonces.get(key);
    if (existingExp && existingExp > now) {
      return false;
    }
    this.nonces.set(key, now + ttlSeconds * 1000);
    return true;
  }

  async getRateLimitCount(key: string): Promise<number> {
    const entry = this.rateLimits.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.rateLimits.delete(key);
      return 0;
    }
    return entry.count;
  }

  async incrementRateLimit(key: string, windowSeconds: number): Promise<number> {
    const now = Date.now();
    const entry = this.rateLimits.get(key);
    if (!entry || entry.expiresAt <= now) {
      this.rateLimits.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
      return 1;
    }
    entry.count += 1;
    return entry.count;
  }

  async clearRateLimit(key: string): Promise<void> {
    this.rateLimits.delete(key);
  }

  async setEphemeralSecurityCode(
    paymentId: string,
    code: string,
    ttlSeconds = 1800
  ): Promise<void> {
    this.ephemeralSecCodes.set(paymentId, {
      code,
      expiresAt: Date.now() + ttlSeconds * 1000
    });
  }

  async getEphemeralSecurityCode(paymentId: string): Promise<string | null> {
    const entry = this.ephemeralSecCodes.get(paymentId);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.ephemeralSecCodes.delete(paymentId);
      return null;
    }
    return entry.code;
  }

  async ingestPayment(input: IngestPaymentInput): Promise<IngestPaymentResult> {
    const nowMs = input.now_ms ?? Date.now();
    const tenant = this.tenants.get(input.tenant_id);
    if (!tenant) {
      throw new Error('Tenant not found');
    }

    // Layer 1: client_event_id idempotency
    const existingByClientEvent = this.payments.find(
      (p) => p.tenant_id === input.tenant_id && p.client_event_id === input.client_event_id
    );
    if (existingByClientEvent) {
      return {
        payment: existingByClientEvent,
        is_duplicate: true,
        duplicate_reason: 'duplicate_client_event',
        relayed: false,
        reason: 'duplicate_client_event',
        trial_just_started: false,
        tenant_status: tenant.status,
        show_security_code: tenant.settings.show_security_code
      };
    }

    // Layer 2: Exact Android notification (notification_key_hash + occurred_at_ms + text_hash)
    const existingByNotif = this.payments.find(
      (p) =>
        p.tenant_id === input.tenant_id &&
        p.notification_key_hash === input.notification_key_hash &&
        p.occurred_at_ms === input.occurred_at_ms &&
        p.text_hash === input.text_hash
    );
    if (existingByNotif) {
      return {
        payment: existingByNotif,
        is_duplicate: true,
        duplicate_reason: 'duplicate_notification',
        relayed: false,
        reason: 'duplicate_notification',
        trial_just_started: false,
        tenant_status: tenant.status,
        show_security_code: tenant.settings.show_security_code
      };
    }

    // Layer 3: Business fingerprint dedup (10m with security_code, 5s window without security_code)
    const fpKey = `${input.tenant_id}:${input.content_fingerprint}`;
    const fpEntry = this.fingerprintCache.get(fpKey);
    if (fpEntry && fpEntry.expiresAt > nowMs) {
      if (input.has_security_code) {
        const prev = this.payments.find(
          (p) => p.tenant_id === input.tenant_id && p.content_fingerprint === input.content_fingerprint
        );
        if (prev) {
          return {
            payment: prev,
            is_duplicate: true,
            duplicate_reason: 'duplicate_fingerprint',
            relayed: false,
            reason: 'duplicate_fingerprint',
            trial_just_started: false,
            tenant_status: tenant.status,
            show_security_code: tenant.settings.show_security_code
          };
        }
      } else if (Math.abs(input.occurred_at_ms - fpEntry.occurredAtMs) <= 5000) {
        const prev = this.payments.find(
          (p) => p.tenant_id === input.tenant_id && p.content_fingerprint === input.content_fingerprint
        );
        if (prev) {
          return {
            payment: prev,
            is_duplicate: true,
            duplicate_reason: 'duplicate_fingerprint_window',
            relayed: false,
            reason: 'duplicate_fingerprint_window',
            trial_just_started: false,
            tenant_status: tenant.status,
            show_security_code: tenant.settings.show_security_code
          };
        }
      }
    }

    let trialJustStarted = false;
    let status: PaymentStatus = 'confirmed';
    let relayed = true;
    let reason: string | undefined;

    if (input.is_grouped_summary) {
      status = 'summary_ignored';
      reason = 'grouped_summary';
      // Still relay grouped warning if tenant is not suspended/paused
      const schedule = checkRelaySchedule(tenant.settings, nowMs);
      if (tenant.status === 'suspended' || !schedule.allowed) {
        relayed = false;
        reason = tenant.status === 'suspended' ? 'subscription_expired' : schedule.reason;
      }
    } else {
      // Trigger automatic trial on first real payment detected
      if (tenant.status === 'onboarding') {
        const trialStart = new Date(nowMs);
        const trialEnd = new Date(nowMs + input.trial_days * 24 * 60 * 60 * 1000);
        tenant.status = 'trial';
        tenant.trial_started_at = trialStart.toISOString();
        tenant.trial_ends_at = trialEnd.toISOString();
        tenant.updated_at = trialStart.toISOString();

        const sub: Subscription = {
          id: crypto.randomUUID(),
          tenant_id: tenant.id,
          plan_code: 'pilot_trial',
          status: 'trialing',
          period_start: trialStart.toISOString(),
          period_end: trialEnd.toISOString(),
          grace_until: null,
          payment_method: 'trial_auto',
          external_ref: null,
          notes: 'Auto-started on first detected payment',
          created_at: trialStart.toISOString(),
          updated_at: trialStart.toISOString()
        };
        const list = this.subscriptions.get(tenant.id) ?? [];
        list.push(sub);
        this.subscriptions.set(tenant.id, list);
        trialJustStarted = true;
      }

      if (tenant.status === 'suspended') {
        status = 'suppressed_expired';
        relayed = false;
        reason = 'subscription_expired';
      } else {
        const schedule = checkRelaySchedule(tenant.settings, nowMs);
        if (!schedule.allowed) {
          status = 'suppressed_schedule';
          relayed = false;
          reason = schedule.reason;
        }
      }
    }

    const payment: Payment = {
      id: crypto.randomUUID(),
      tenant_id: input.tenant_id,
      branch_id: input.branch_id,
      register_id: input.register_id,
      source_device_id: input.source_device_id,
      provider: input.provider,
      amount_cents: input.amount_cents,
      currency: input.currency,
      sender_name: input.sender_name,
      has_security_code: input.has_security_code,
      occurred_at_ms: input.occurred_at_ms,
      client_event_id: input.client_event_id,
      notification_key_hash: input.notification_key_hash,
      text_hash: input.text_hash,
      content_fingerprint: input.content_fingerprint,
      is_grouped_summary: input.is_grouped_summary,
      status,
      created_at: new Date(nowMs).toISOString()
    };

    this.payments.push(payment);

    // Update fingerprint cache
    const ttlMs = input.has_security_code ? 10 * 60 * 1000 : 60 * 1000;
    this.fingerprintCache.set(fpKey, {
      occurredAtMs: input.occurred_at_ms,
      expiresAt: nowMs + ttlMs
    });

    return {
      payment,
      is_duplicate: false,
      relayed,
      reason,
      trial_just_started: trialJustStarted,
      tenant_status: tenant.status,
      show_security_code: tenant.settings.show_security_code
    };
  }

  async getWorkerTodayPayments(
    tenantId: string,
    registerId: string,
    sinceTs: number,
    todayStartMs: number
  ): Promise<Payment[]> {
    const floorTs = Math.max(sinceTs, todayStartMs - 1);
    return this.payments
      .filter(
        (p) =>
          p.tenant_id === tenantId &&
          p.register_id === registerId &&
          p.occurred_at_ms > floorTs &&
          (p.status === 'confirmed' || p.status === 'summary_ignored')
      )
      .sort((a, b) => b.occurred_at_ms - a.occurred_at_ms)
      .slice(0, 100);
  }

  async getOwnerPaymentsSummary(
    tenantId: string,
    nowMs = Date.now()
  ): Promise<OwnerSummaryResult> {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error('Tenant not found');

    const todayStart = getLimaStartOfDayMs(nowMs);
    const yesterday = getLimaYesterdayRangeMs(nowMs);
    const last7Start = getLimaLast7DaysStartMs(nowMs);

    const validPayments = this.payments.filter(
      (p) =>
        p.tenant_id === tenantId &&
        !p.is_grouped_summary &&
        (p.status === 'confirmed' || p.status === 'suppressed_expired')
    );

    let today_cents = 0;
    let yesterday_cents = 0;
    let last_7_days_cents = 0;

    for (const p of validPayments) {
      if (p.occurred_at_ms >= todayStart) today_cents += p.amount_cents;
      if (p.occurred_at_ms >= yesterday.startMs && p.occurred_at_ms < yesterday.endMs) {
        yesterday_cents += p.amount_cents;
      }
      if (p.occurred_at_ms >= last7Start) last_7_days_cents += p.amount_cents;
    }

    const recentRaw = this.payments
      .filter((p) => p.tenant_id === tenantId)
      .sort((a, b) => b.occurred_at_ms - a.occurred_at_ms)
      .slice(0, 20);

    const showSec = Boolean(tenant.settings.show_security_code);
    const recent_payments = await Promise.all(
      recentRaw.map(async (p) => ({
        id: p.id,
        provider: p.provider,
        amount_cents: p.amount_cents,
        currency: p.currency,
        sender_name: p.sender_name,
        security_code:
          showSec && p.has_security_code ? await this.getEphemeralSecurityCode(p.id) : null,
        occurred_at_ms: p.occurred_at_ms,
        status: p.status,
        is_grouped_summary: p.is_grouped_summary
      }))
    );

    return {
      today_cents,
      yesterday_cents,
      last_7_days_cents,
      trial_ends_at: tenant.trial_ends_at,
      subscription_status: tenant.status,
      settings: tenant.settings,
      recent_payments
    };
  }

  async updateSubscriptionAdmin(
    tenantId: string,
    input: UpdateSubscriptionInput
  ): Promise<{ tenant: Tenant; subscription: Subscription } | null> {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return null;

    const now = new Date();
    const days = input.days ?? 30;
    const subs = this.subscriptions.get(tenantId) ?? [];
    const latest = subs.length > 0 ? subs[subs.length - 1] : null;

    let newPeriodEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    if (input.action === 'extend' && latest) {
      const currentEndMs = Date.parse(latest.period_end);
      const baseMs = Number.isFinite(currentEndMs) && currentEndMs > now.getTime()
        ? currentEndMs
        : now.getTime();
      newPeriodEnd = new Date(baseMs + days * 24 * 60 * 60 * 1000);
    }

    let nextTenantStatus = tenant.status;
    let nextSubStatus: Subscription['status'] = 'active';
    if (input.action === 'suspend') {
      nextTenantStatus = 'suspended';
      nextSubStatus = 'expired';
      newPeriodEnd = latest ? new Date(latest.period_end) : now;
    } else {
      nextTenantStatus = 'active';
      nextSubStatus = 'active';
    }

    tenant.status = nextTenantStatus;
    tenant.updated_at = now.toISOString();

    const sub: Subscription = {
      id: crypto.randomUUID(),
      tenant_id: tenantId,
      plan_code: input.plan_code ?? latest?.plan_code ?? 'pilot_basic',
      status: nextSubStatus,
      period_start: now.toISOString(),
      period_end: newPeriodEnd.toISOString(),
      grace_until: new Date(newPeriodEnd.getTime() + input.grace_hours * 3600 * 1000).toISOString(),
      payment_method: 'manual_yape',
      external_ref: input.payment_ref ?? null,
      notes: input.notes ?? null,
      created_at: now.toISOString(),
      updated_at: now.toISOString()
    };
    subs.push(sub);
    this.subscriptions.set(tenantId, subs);

    return { tenant, subscription: sub };
  }

  async evaluateSubscriptionsWatchdog(
    nowMs: number,
    graceHours: number
  ): Promise<WatchdogTransition[]> {
    const transitions: WatchdogTransition[] = [];
    const inNightWindow = isInLimaNightSuspensionWindow(nowMs);
    const nowIso = new Date(nowMs).toISOString();

    for (const tenant of this.tenants.values()) {
      if (tenant.status !== 'trial' && tenant.status !== 'active' && tenant.status !== 'past_due') {
        continue;
      }
      const subs = this.subscriptions.get(tenant.id) ?? [];
      const latest = subs.length > 0 ? subs[subs.length - 1] : null;
      const registerIds = Array.from(this.registers.values())
        .filter((r) => r.tenant_id === tenant.id)
        .map((r) => r.id);

      if (tenant.status === 'trial' && tenant.trial_ends_at) {
        const endMs = Date.parse(tenant.trial_ends_at);
        if (Number.isFinite(endMs) && nowMs >= endMs) {
          const graceUntil = new Date(endMs + graceHours * 3600 * 1000).toISOString();
          tenant.status = 'past_due';
          tenant.updated_at = nowIso;
          if (latest) {
            latest.status = 'past_due';
            latest.grace_until = graceUntil;
            latest.updated_at = nowIso;
          }
          transitions.push({
            tenant_id: tenant.id,
            register_ids: registerIds,
            previous_status: 'trial',
            new_status: 'past_due',
            reason: 'entered_grace',
            grace_until: graceUntil
          });
          continue;
        }
      }

      if (tenant.status === 'active' && latest) {
        const endMs = Date.parse(latest.period_end);
        if (Number.isFinite(endMs) && nowMs >= endMs) {
          const graceUntil =
            latest.grace_until ?? new Date(endMs + graceHours * 3600 * 1000).toISOString();
          tenant.status = 'past_due';
          tenant.updated_at = nowIso;
          latest.status = 'past_due';
          latest.grace_until = graceUntil;
          latest.updated_at = nowIso;
          transitions.push({
            tenant_id: tenant.id,
            register_ids: registerIds,
            previous_status: 'active',
            new_status: 'past_due',
            reason: 'entered_grace',
            grace_until: graceUntil
          });
          continue;
        }
      }

      if (tenant.status === 'past_due' && inNightWindow) {
        const graceMs = latest?.grace_until
          ? Date.parse(latest.grace_until)
          : tenant.trial_ends_at
            ? Date.parse(tenant.trial_ends_at) + graceHours * 3600 * 1000
            : nowMs;
        if (Number.isFinite(graceMs) && nowMs >= graceMs) {
          tenant.status = 'suspended';
          tenant.updated_at = nowIso;
          if (latest) {
            latest.status = 'expired';
            latest.updated_at = nowIso;
          }
          transitions.push({
            tenant_id: tenant.id,
            register_ids: registerIds,
            previous_status: 'past_due',
            new_status: 'suspended',
            reason: 'suspended_night_window'
          });
        }
      }
    }

    return transitions;
  }

  async upsertHeartbeat(hb: HeartbeatSnapshot, ttlSeconds = 210): Promise<void> {
    const dev = this.devices.get(hb.device_id);
    if (dev) {
      dev.last_seen_at = hb.last_seen_at;
    }
    const expiresAt = Date.now() + ttlSeconds * 1000;
    this.deviceHeartbeats.set(hb.device_id, { hb, expiresAt });
    if (hb.role === 'owner_listener') {
      this.heartbeats.set(`${hb.tenant_id}:${hb.register_id}`, { hb, expiresAt });
    }
  }

  async getDeviceHeartbeats(deviceIds: string[]): Promise<Map<string, HeartbeatSnapshot>> {
    const now = Date.now();
    const out = new Map<string, HeartbeatSnapshot>();
    for (const id of deviceIds) {
      const entry = this.deviceHeartbeats.get(id);
      if (entry && entry.expiresAt > now) {
        out.set(id, entry.hb);
      }
    }
    return out;
  }

  async getOwnerHeartbeat(
    tenantId: string,
    registerId: string
  ): Promise<HeartbeatSnapshot | null> {
    const entry = this.heartbeats.get(`${tenantId}:${registerId}`);
    if (!entry || entry.expiresAt <= Date.now()) return null;
    return entry.hb;
  }

  async getAllOwnerHeartbeats(): Promise<HeartbeatSnapshot[]> {
    const now = Date.now();
    const out: HeartbeatSnapshot[] = [];
    for (const entry of this.heartbeats.values()) {
      if (entry.expiresAt > now) out.push(entry.hb);
    }
    return out;
  }

  async getRegexBundle(): Promise<RegexBundle> {
    const active = this.regexRules
      .filter((r) => r.is_active)
      .sort((a, b) => a.priority - b.priority);
    const maxVersion = this.regexRules.reduce((m, r) => Math.max(m, r.version), 1);
    return {
      version: maxVersion,
      allowed_packages: this.allowedPackages,
      ignore_patterns: this.ignorePatterns,
      rules: active
    };
  }

  async listRegexAdmin(): Promise<RegexBundle> {
    const maxVersion = this.regexRules.reduce((m, r) => Math.max(m, r.version), 1);
    return {
      version: maxVersion,
      allowed_packages: this.allowedPackages,
      ignore_patterns: this.ignorePatterns,
      rules: [...this.regexRules].sort((a, b) => b.version - a.version || a.priority - b.priority)
    };
  }

  async createRegexRule(input: {
    provider: string;
    package_name: string;
    pattern: string;
    groups_map: Record<string, string | number>;
    priority: number;
    is_active?: boolean;
  }): Promise<RegexRule> {
    const maxVersion = this.regexRules.reduce((m, r) => Math.max(m, r.version), 0);
    const rule: RegexRule = {
      id: crypto.randomUUID(),
      version: maxVersion + 1,
      provider: input.provider,
      package_name: input.package_name,
      pattern: input.pattern,
      groups_map: input.groups_map,
      priority: input.priority,
      is_active: input.is_active ?? true,
      created_at: new Date().toISOString()
    };
    this.regexRules.push(rule);
    return rule;
  }

  async addAuditLog(entry: {
    tenant_id: string | null;
    actor_type: string;
    actor_id: string;
    action: string;
    metadata?: Record<string, unknown>;
    ip?: string | null;
  }): Promise<void> {
    const tenant = entry.tenant_id ? this.tenants.get(entry.tenant_id) : null;
    this.auditLogs.unshift({
      id: this.nextAuditId++,
      tenant_id: entry.tenant_id,
      business_name: tenant?.business_name ?? null,
      actor_type: entry.actor_type,
      actor_id: entry.actor_id,
      action: entry.action,
      metadata: entry.metadata ?? {},
      ip: entry.ip ?? null,
      created_at: new Date().toISOString()
    });
  }

  async listAuditLogs(filter: {
    tenant_id?: string;
    action?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: AuditLog[]; total: number }> {
    let filtered = this.auditLogs;
    if (filter.tenant_id) {
      filtered = filtered.filter((a) => a.tenant_id === filter.tenant_id);
    }
    if (filter.action) {
      filtered = filtered.filter((a) => a.action.includes(filter.action!));
    }
    const offset = filter.offset ?? 0;
    const limit = filter.limit ?? 50;
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length
    };
  }

  async publishRealtime(channel: string, msg: RealtimeMessage): Promise<void> {
    this.emitter.emit('rt', channel, msg);
  }

  async subscribeRealtime(
    handler: (channel: string, msg: RealtimeMessage) => void
  ): Promise<() => Promise<void>> {
    this.emitter.on('rt', handler);
    return async () => {
      this.emitter.off('rt', handler);
    };
  }
}
