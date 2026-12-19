import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import pg from 'pg';
import type {
  AllowedPackage,
  AuditLog,
  Branch,
  Device,
  HeartbeatSnapshot,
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

const { Pool } = pg;
const RT_CHANNEL_PREFIX = 'yapevoz:rt:';
const REGEX_CACHE_KEY = 'yapevoz:regex:bundle:v1';

export interface PostgresRedisStoreOptions {
  databaseUrl: string;
  redisUrl: string;
  pgSsl?: boolean;
  pgSslRejectUnauthorized?: boolean;
  redisTlsRejectUnauthorized?: boolean;
}

export class PostgresRedisStore implements BackendStore {
  private pool: pg.Pool;
  private redis: Redis;
  private subRedis: Redis;

  constructor(opts: PostgresRedisStoreOptions) {
    const usePgSsl =
      opts.pgSsl ||
      opts.databaseUrl.includes('sslmode=require') ||
      opts.databaseUrl.includes('ssl=true');

    this.pool = new Pool({
      connectionString: opts.databaseUrl,
      max: 20,
      ssl: usePgSsl ? { rejectUnauthorized: opts.pgSslRejectUnauthorized ?? false } : undefined
    });

    const redisTls = opts.redisUrl.startsWith('rediss://')
      ? { rejectUnauthorized: opts.redisTlsRejectUnauthorized ?? false }
      : undefined;

    this.redis = new Redis(opts.redisUrl, {
      maxRetriesPerRequest: 3,
      tls: redisTls
    });
    this.subRedis = new Redis(opts.redisUrl, {
      maxRetriesPerRequest: 3,
      tls: redisTls
    });
  }

  async init(): Promise<void> {
    await this.pool.query('SELECT 1');
    await this.redis.ping();
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.pool.end(), this.redis.quit(), this.subRedis.quit()]);
  }

  async checkReady(): Promise<ReadinessResult> {
    let pgOk: 'ok' | 'error' = 'ok';
    let redisOk: 'ok' | 'error' = 'ok';
    const errors: string[] = [];

    try {
      await this.pool.query('SELECT 1');
    } catch (err) {
      pgOk = 'error';
      errors.push(`postgres: ${err instanceof Error ? err.message : 'failed'}`);
    }

    try {
      await this.redis.ping();
    } catch (err) {
      redisOk = 'error';
      errors.push(`redis: ${err instanceof Error ? err.message : 'failed'}`);
    }

    return {
      ok: pgOk === 'ok' && redisOk === 'ok',
      storage: 'postgres',
      postgres: pgOk,
      redis: redisOk,
      error: errors.length > 0 ? errors.join('; ') : undefined
    };
  }

  private async withSystemTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async withTenantTx<T>(
    tenantId: string,
    fn: (client: pg.PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'false', true)");
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private mapTenant(row: Record<string, unknown>): Tenant {
    return {
      id: String(row.id),
      business_name: String(row.business_name),
      doc_number: row.doc_number ? String(row.doc_number) : null,
      owner_phone: String(row.owner_phone),
      status: row.status as Tenant['status'],
      trial_started_at: row.trial_started_at
        ? new Date(String(row.trial_started_at)).toISOString()
        : null,
      trial_ends_at: row.trial_ends_at ? new Date(String(row.trial_ends_at)).toISOString() : null,
      settings: row.settings as TenantSettings,
      created_at: new Date(String(row.created_at)).toISOString(),
      updated_at: new Date(String(row.updated_at)).toISOString()
    };
  }

  private mapDevice(row: Record<string, unknown>): Device {
    return {
      id: String(row.id),
      tenant_id: String(row.tenant_id),
      branch_id: String(row.branch_id),
      register_id: String(row.register_id),
      role: row.role as Device['role'],
      device_name: String(row.device_name),
      alias: row.alias ? String(row.alias) : null,
      android_id_hash: String(row.android_id_hash),
      device_secret_enc: row.device_secret_enc ? String(row.device_secret_enc) : null,
      refresh_token_hash: row.refresh_token_hash ? String(row.refresh_token_hash) : null,
      fcm_token: row.fcm_token ? String(row.fcm_token) : null,
      app_version: row.app_version ? String(row.app_version) : null,
      os_info: row.os_info ? String(row.os_info) : null,
      last_seen_at: row.last_seen_at ? new Date(String(row.last_seen_at)).toISOString() : null,
      is_muted: Boolean(row.is_muted),
      muted_until: row.muted_until ? new Date(String(row.muted_until)).toISOString() : null,
      is_paused: Boolean(row.is_paused),
      paused_until: row.paused_until ? new Date(String(row.paused_until)).toISOString() : null,
      is_revoked: Boolean(row.is_revoked),
      revoked_at: row.revoked_at ? new Date(String(row.revoked_at)).toISOString() : null,
      created_at: new Date(String(row.created_at)).toISOString()
    };
  }

  private mapPayment(row: Record<string, unknown>): Payment {
    return {
      id: String(row.id),
      tenant_id: String(row.tenant_id),
      branch_id: String(row.branch_id),
      register_id: String(row.register_id),
      source_device_id: String(row.source_device_id),
      provider: String(row.provider),
      amount_cents: Number(row.amount_cents),
      currency: String(row.currency).trim(),
      sender_name: String(row.sender_name),
      has_security_code: Boolean(row.has_security_code),
      occurred_at_ms: Number(row.occurred_at_ms),
      client_event_id: String(row.client_event_id),
      notification_key_hash: String(row.notification_key_hash),
      text_hash: String(row.text_hash),
      content_fingerprint: String(row.content_fingerprint),
      is_grouped_summary: Boolean(row.is_grouped_summary),
      status: row.status as PaymentStatus,
      created_at: new Date(String(row.created_at)).toISOString()
    };
  }

  async registerOwner(input: RegisterOwnerInput): Promise<RegisterOwnerResult> {
    try {
      return await this.withSystemTx(async (client) => {
        const tRes = await client.query(
          `INSERT INTO tenants (business_name, owner_phone, status)
           VALUES ($1, $2, 'onboarding') RETURNING *`,
          [input.business_name, input.owner_phone]
        );
        const tenant = this.mapTenant(tRes.rows[0]);

        const bRes = await client.query(
          `INSERT INTO branches (tenant_id, name, timezone, is_default)
           VALUES ($1, 'Principal', 'America/Lima', true) RETURNING *`,
          [tenant.id]
        );
        const branch = bRes.rows[0] as Branch;

        const rRes = await client.query(
          `INSERT INTO registers (tenant_id, branch_id, name, is_default)
           VALUES ($1, $2, 'Caja 1', true) RETURNING *`,
          [tenant.id, branch.id]
        );
        const register = rRes.rows[0] as Register;

        const uRes = await client.query(
          `INSERT INTO users (tenant_id, role, phone, email, firebase_uid, auth_provider, display_name, pin_hash, is_superadmin)
           VALUES ($1, 'owner', $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
          [
            tenant.id,
            input.owner_phone,
            input.email ?? null,
            input.firebase_uid ?? null,
            input.auth_provider ?? 'legacy_phone',
            input.display_name ?? null,
            input.pin_hash,
            Boolean(input.is_superadmin)
          ]
        );
        const user = uRes.rows[0] as User;

        const dRes = await client.query(
          `INSERT INTO devices (
            tenant_id, branch_id, register_id, role, device_name,
            android_id_hash, device_secret_enc, refresh_token_hash, last_seen_at
          ) VALUES ($1, $2, $3, 'owner_listener', $4, $5, $6, $7, NOW()) RETURNING *`,
          [
            tenant.id,
            branch.id,
            register.id,
            input.device_name,
            input.android_id_hash,
            input.device_secret_enc,
            input.refresh_token_hash
          ]
        );
        const device = this.mapDevice(dRes.rows[0]);

        return { tenant, branch, register, user, device };
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr.code === '23505') {
        const conflict = new Error('El número de teléfono ya se encuentra registrado') as Error & {
          statusCode?: number;
        };
        conflict.statusCode = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async registerOwnerFirebase(
    input: RegisterOwnerFirebaseInput
  ): Promise<RegisterOwnerFirebaseResult> {
    try {
      return await this.withSystemTx(async (client) => {
        const tRes = await client.query(
          `INSERT INTO tenants (business_name, owner_phone, status)
           VALUES ($1, $2, 'onboarding') RETURNING *`,
          [input.business_name, input.owner_phone]
        );
        const tenant = this.mapTenant(tRes.rows[0]);

        const bRes = await client.query(
          `INSERT INTO branches (tenant_id, name, timezone, is_default)
           VALUES ($1, 'Principal', 'America/Lima', true) RETURNING *`,
          [tenant.id]
        );
        const branch = bRes.rows[0] as Branch;

        const rRes = await client.query(
          `INSERT INTO registers (tenant_id, branch_id, name, is_default)
           VALUES ($1, $2, 'Caja 1', true) RETURNING *`,
          [tenant.id, branch.id]
        );
        const register = rRes.rows[0] as Register;

        const uRes = await client.query(
          `INSERT INTO users (tenant_id, role, phone, email, firebase_uid, auth_provider, display_name, pin_hash, is_superadmin)
           VALUES ($1, 'owner', $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
          [
            tenant.id,
            input.owner_phone,
            input.email,
            input.firebase_uid,
            input.auth_provider,
            input.display_name,
            input.pin_hash,
            input.is_superadmin
          ]
        );
        const user = uRes.rows[0] as User;

        if (input.client_type === 'android') {
          const dRes = await client.query(
            `INSERT INTO devices (
              tenant_id, branch_id, register_id, role, device_name,
              android_id_hash, device_secret_enc, refresh_token_hash, last_seen_at
            ) VALUES ($1, $2, $3, 'owner_listener', $4, $5, $6, $7, NOW()) RETURNING *`,
            [
              tenant.id,
              branch.id,
              register.id,
              input.device_name ?? 'Android Dueño',
              input.android_id_hash ?? crypto.randomUUID(),
              input.device_secret_enc ?? null,
              input.refresh_token_hash
            ]
          );
          return { tenant, branch, register, user, device: this.mapDevice(dRes.rows[0]) };
        }

        const wsRes = await client.query(
          `INSERT INTO web_sessions (tenant_id, branch_id, register_id, user_id, refresh_token_hash)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [tenant.id, branch.id, register.id, user.id, input.refresh_token_hash]
        );
        const r = wsRes.rows[0];
        const web_session: WebSession = {
          id: String(r.id),
          tenant_id: String(r.tenant_id),
          branch_id: String(r.branch_id),
          register_id: String(r.register_id),
          user_id: String(r.user_id),
          refresh_token_hash: r.refresh_token_hash ? String(r.refresh_token_hash) : null,
          is_revoked: Boolean(r.is_revoked),
          revoked_at: null,
          last_seen_at: r.last_seen_at ? new Date(String(r.last_seen_at)).toISOString() : null,
          created_at: new Date(String(r.created_at)).toISOString()
        };
        return { tenant, branch, register, user, web_session };
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr.code === '23505') {
        const msg =
          pgErr.constraint?.includes('email')
            ? 'Este correo ya tiene un negocio registrado'
            : pgErr.constraint?.includes('firebase_uid')
              ? 'Esta cuenta ya tiene un negocio registrado'
              : 'Este número de celular ya está registrado';
        const conflict = new Error(msg) as Error & { statusCode?: number };
        conflict.statusCode = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async createTenantAdmin(input: CreateTenantAdminInput): Promise<Tenant> {
    try {
      return await this.withSystemTx(async (client) => {
        const tRes = await client.query(
          `INSERT INTO tenants (business_name, doc_number, owner_phone, status)
           VALUES ($1, $2, $3, $4) RETURNING *`,
          [input.business_name, input.doc_number ?? null, input.owner_phone, input.status ?? 'onboarding']
        );
        const tenant = this.mapTenant(tRes.rows[0]);

        const bRes = await client.query(
          `INSERT INTO branches (tenant_id, name, timezone, is_default)
           VALUES ($1, 'Principal', 'America/Lima', true) RETURNING id`,
          [tenant.id]
        );
        await client.query(
          `INSERT INTO registers (tenant_id, branch_id, name, is_default)
           VALUES ($1, $2, 'Caja 1', true)`,
          [tenant.id, bRes.rows[0].id]
        );
        if (input.pin_hash) {
          await client.query(
            `INSERT INTO users (tenant_id, role, phone, pin_hash)
             VALUES ($1, 'owner', $2, $3)`,
            [tenant.id, input.owner_phone, input.pin_hash]
          );
        }
        return tenant;
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr.code === '23505') {
        const conflict = new Error('owner_phone already exists') as Error & { statusCode?: number };
        conflict.statusCode = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async getTenantById(tenantId: string): Promise<Tenant | null> {
    return this.withSystemTx(async (client) => {
      const res = await client.query('SELECT * FROM tenants WHERE id = $1', [tenantId]);
      return res.rows[0] ? this.mapTenant(res.rows[0]) : null;
    });
  }

  async updateTenantSettings(tenantId: string, settings: TenantSettings): Promise<Tenant | null> {
    return this.withSystemTx(async (client) => {
      const res = await client.query(
        `UPDATE tenants SET settings = $2::jsonb, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [tenantId, JSON.stringify(settings)]
      );
      return res.rows[0] ? this.mapTenant(res.rows[0]) : null;
    });
  }

  async listTenantsOverview(nowMs = Date.now()): Promise<AdminOverviewResult> {
    const hbs = await this.getAllOwnerHeartbeats();
    const hbMap = new Map<string, HeartbeatSnapshot>();
    for (const h of hbs) {
      hbMap.set(`${h.tenant_id}:${h.register_id}`, h);
    }

    return this.withSystemTx(async (client) => {
      const tRes = await client.query(`
        SELECT t.*,
          (SELECT r.id FROM registers r WHERE r.tenant_id = t.id AND r.is_default = true LIMIT 1) AS default_register_id,
          (SELECT COUNT(*)::int FROM devices d WHERE d.tenant_id = t.id AND d.role = 'worker_speaker' AND d.is_revoked = false) AS active_workers_count,
          (SELECT s.period_end FROM subscriptions s WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS sub_period_end
        FROM tenants t
        ORDER BY t.created_at DESC
      `);

      const pRes = await client.query(`
        SELECT DISTINCT ON (tenant_id) id, tenant_id, amount_cents, currency, provider, sender_name, occurred_at_ms, status
        FROM payments
        WHERE is_grouped_summary = false
        ORDER BY tenant_id, occurred_at_ms DESC
      `);
      const lastPaymentByTenant = new Map<string, Record<string, unknown>>();
      for (const row of pRes.rows) {
        lastPaymentByTenant.set(String(row.tenant_id), row);
      }

      let online_count = 0;
      let verifying_count = 0;
      let offline_count = 0;
      let unknown_count = 0;
      let active_trials = 0;
      let past_due_count = 0;
      let suspended_count = 0;

      const tenants = tRes.rows.map((row) => {
        const tenant = this.mapTenant(row);
        const regId = row.default_register_id ? String(row.default_register_id) : '';
        const hb = regId ? hbMap.get(`${tenant.id}:${regId}`) ?? null : null;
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

        const lp = lastPaymentByTenant.get(tenant.id);

        return {
          id: tenant.id,
          business_name: tenant.business_name,
          owner_phone: tenant.owner_phone,
          subscription_status: tenant.status,
          trial_ends_at: tenant.trial_ends_at,
          period_end: row.sub_period_end
            ? new Date(String(row.sub_period_end)).toISOString()
            : tenant.trial_ends_at,
          active_workers_count: Number(row.active_workers_count ?? 0),
          heartbeat: {
            status: hbStatus,
            nls_connected: hb ? hb.nls_connected : false,
            battery_pct: hb ? hb.battery_pct : null,
            network_type: hb ? hb.network_type : null,
            last_seen_at: hb ? hb.last_seen_at : null
          },
          last_payment: lp
            ? {
                id: String(lp.id),
                amount_cents: Number(lp.amount_cents),
                currency: String(lp.currency).trim(),
                provider: String(lp.provider),
                sender_name: String(lp.sender_name),
                occurred_at_ms: Number(lp.occurred_at_ms),
                status: lp.status as PaymentStatus
              }
            : null,
          created_at: tenant.created_at
        };
      });

      return {
        summary: {
          total_tenants: tenants.length,
          online_count,
          verifying_count,
          offline_count,
          unknown_count,
          active_trials,
          past_due_count,
          suspended_count
        },
        tenants
      };
    });
  }

  async getDeviceById(deviceId: string): Promise<Device | null> {
    return this.withSystemTx(async (client) => {
      const res = await client.query('SELECT * FROM devices WHERE id = $1', [deviceId]);
      return res.rows[0] ? this.mapDevice(res.rows[0]) : null;
    });
  }

  async getDeviceByRefreshTokenHash(refreshTokenHash: string): Promise<Device | null> {
    return this.withSystemTx(async (client) => {
      const res = await client.query('SELECT * FROM devices WHERE refresh_token_hash = $1', [
        refreshTokenHash
      ]);
      return res.rows[0] ? this.mapDevice(res.rows[0]) : null;
    });
  }

  async rotateDeviceRefreshToken(deviceId: string, newRefreshTokenHash: string): Promise<void> {
    await this.withSystemTx(async (client) => {
      await client.query('UPDATE devices SET refresh_token_hash = $2 WHERE id = $1', [
        deviceId,
        newRefreshTokenHash
      ]);
    });
  }

  async listDevicesByTenant(tenantId: string): Promise<Device[]> {
    return this.withTenantTx(tenantId, async (client) => {
      const res = await client.query('SELECT * FROM devices ORDER BY created_at DESC');
      return res.rows.map((r) => this.mapDevice(r));
    });
  }

  async patchDeviceControls(
    tenantId: string,
    deviceId: string,
    patch: PatchDeviceControlsInput
  ): Promise<Device | null> {
    return this.withTenantTx(tenantId, async (client) => {
      const curRes = await client.query(
        'SELECT * FROM devices WHERE id = $1 AND tenant_id = $2 AND is_revoked = false FOR UPDATE',
        [deviceId, tenantId]
      );
      if (curRes.rows.length === 0) return null;
      const cur = this.mapDevice(curRes.rows[0]);

      const nextAlias = patch.alias !== undefined ? patch.alias : cur.alias;
      const nextIsMuted = patch.is_muted !== undefined ? patch.is_muted : cur.is_muted;
      const nextMutedUntil = patch.muted_until !== undefined ? patch.muted_until : cur.muted_until;
      const nextIsPaused = patch.is_paused !== undefined ? patch.is_paused : cur.is_paused;
      const nextPausedUntil =
        patch.paused_until !== undefined ? patch.paused_until : cur.paused_until;

      const updRes = await client.query(
        `UPDATE devices
         SET alias = $3, is_muted = $4, muted_until = $5, is_paused = $6, paused_until = $7
         WHERE id = $1 AND tenant_id = $2
         RETURNING *`,
        [
          deviceId,
          tenantId,
          nextAlias,
          nextIsMuted,
          nextMutedUntil,
          nextIsPaused,
          nextPausedUntil
        ]
      );
      return this.mapDevice(updRes.rows[0]);
    });
  }

  async reconnectOrReplaceOwnerListener(
    input: ReconnectOwnerListenerInput
  ): Promise<{ device: Device; revoked_device_ids: string[] }> {
    const result = await this.withTenantTx(input.tenant_id, async (client) => {
      const existingRes = await client.query(
        `SELECT * FROM devices
         WHERE tenant_id = $1 AND role = 'owner_listener' AND is_revoked = false
         ORDER BY created_at DESC FOR UPDATE`,
        [input.tenant_id]
      );
      const existing = existingRes.rows.map((r) => this.mapDevice(r));

      const sameDevice = !input.replace_listener
        ? existing.find((d) => d.android_id_hash === input.android_id_hash)
        : undefined;

      if (sameDevice) {
        const updRes = await client.query(
          `UPDATE devices
           SET device_name = $2, device_secret_enc = $3, refresh_token_hash = $4, last_seen_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            sameDevice.id,
            input.device_name,
            input.device_secret_enc,
            input.refresh_token_hash
          ]
        );
        return { device: this.mapDevice(updRes.rows[0]), revoked_device_ids: [] as string[] };
      }

      const revokedIds = existing.map((d) => d.id);
      if (revokedIds.length > 0) {
        await client.query(
          `UPDATE devices SET is_revoked = true, revoked_at = NOW()
           WHERE id = ANY($1::uuid[]) AND tenant_id = $2`,
          [revokedIds, input.tenant_id]
        );
      }

      const insRes = await client.query(
        `INSERT INTO devices (
          tenant_id, branch_id, register_id, role, device_name,
          android_id_hash, device_secret_enc, refresh_token_hash, last_seen_at
        ) VALUES ($1, $2, $3, 'owner_listener', $4, $5, $6, $7, NOW()) RETURNING *`,
        [
          input.tenant_id,
          input.branch_id,
          input.register_id,
          input.device_name,
          input.android_id_hash,
          input.device_secret_enc,
          input.refresh_token_hash
        ]
      );
      return { device: this.mapDevice(insRes.rows[0]), revoked_device_ids: revokedIds };
    });

    for (const rid of result.revoked_device_ids) {
      await this.redis.setex(`revoked:dev:${rid}`, 86400 * 30, '1');
    }
    return result;
  }

  async revokeDevice(tenantId: string, deviceId: string): Promise<Device | null> {
    const device = await this.withTenantTx(tenantId, async (client) => {
      const res = await client.query(
        `UPDATE devices SET is_revoked = true, revoked_at = NOW()
         WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [deviceId, tenantId]
      );
      return res.rows[0] ? this.mapDevice(res.rows[0]) : null;
    });
    if (device) {
      await this.redis.setex(`revoked:dev:${deviceId}`, 86400 * 30, '1');
    }
    return device;
  }

  async isDeviceRevoked(deviceId: string): Promise<boolean> {
    const cached = await this.redis.get(`revoked:dev:${deviceId}`);
    if (cached === '1') return true;
    const dev = await this.getDeviceById(deviceId);
    if (!dev || dev.is_revoked) {
      await this.redis.setex(`revoked:dev:${deviceId}`, 86400, '1');
      return true;
    }
    return false;
  }

  async updateDeviceFcmToken(
    tenantId: string,
    deviceId: string,
    fcmToken: string
  ): Promise<void> {
    await this.withTenantTx(tenantId, async (client) => {
      await client.query('UPDATE devices SET fcm_token = $2 WHERE id = $1 AND tenant_id = $3', [
        deviceId,
        fcmToken,
        tenantId
      ]);
    });
  }

  async getActiveWorkersForRegister(tenantId: string, registerId: string): Promise<Device[]> {
    return this.withTenantTx(tenantId, async (client) => {
      const res = await client.query(
        `SELECT * FROM devices
         WHERE tenant_id = $1 AND register_id = $2 AND role = 'worker_speaker' AND is_revoked = false`,
        [tenantId, registerId]
      );
      return res.rows.map((r) => this.mapDevice(r));
    });
  }

  async getActiveWorkerFcmTokens(tenantId: string, registerId: string): Promise<string[]> {
    return this.withTenantTx(tenantId, async (client) => {
      const res = await client.query(
        `SELECT fcm_token FROM devices
         WHERE tenant_id = $1 AND register_id = $2 AND role = 'worker_speaker'
           AND is_revoked = false AND fcm_token IS NOT NULL`,
        [tenantId, registerId]
      );
      return res.rows.map((r) => String(r.fcm_token));
    });
  }

  async getOwnerUser(tenantId: string): Promise<User | null> {
    return this.withTenantTx(tenantId, async (client) => {
      const res = await client.query(
        `SELECT * FROM users WHERE tenant_id = $1 AND role = 'owner' AND status = 'active' LIMIT 1`,
        [tenantId]
      );
      return res.rows[0] ? (res.rows[0] as User) : null;
    });
  }

  async findOwnerUserByPhone(phone: string): Promise<{
    user: User;
    tenant: Tenant;
    branch_id: string;
    register_id: string;
  } | null> {
    return this.withSystemTx(async (client) => {
      const uRes = await client.query(
        `SELECT * FROM users WHERE phone = $1 AND role = 'owner' AND status = 'active' LIMIT 1`,
        [phone]
      );
      if (uRes.rows.length === 0) return null;
      const user = uRes.rows[0] as User;

      const tRes = await client.query('SELECT * FROM tenants WHERE id = $1', [user.tenant_id]);
      if (tRes.rows.length === 0) return null;
      const tenant = this.mapTenant(tRes.rows[0]);

      const bRes = await client.query(
        'SELECT id FROM branches WHERE tenant_id = $1 AND is_default = true LIMIT 1',
        [tenant.id]
      );
      const rRes = await client.query(
        'SELECT id FROM registers WHERE tenant_id = $1 AND is_default = true LIMIT 1',
        [tenant.id]
      );
      if (bRes.rows.length === 0 || rRes.rows.length === 0) return null;

      return {
        user,
        tenant,
        branch_id: String(bRes.rows[0].id),
        register_id: String(rRes.rows[0].id)
      };
    });
  }

  async findOwnerByFirebaseOrEmail(
    firebaseUid: string,
    email: string | null,
    authProvider?: string,
    displayName?: string | null
  ): Promise<{
    user: User;
    tenant: Tenant;
    branch_id: string;
    register_id: string;
  } | null> {
    return this.withSystemTx(async (client) => {
      let uRes = await client.query(
        `SELECT * FROM users WHERE firebase_uid = $1 AND role = 'owner' AND status = 'active' LIMIT 1`,
        [firebaseUid]
      );
      if (uRes.rows.length === 0 && email) {
        uRes = await client.query(
          `SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND role = 'owner' AND status = 'active' LIMIT 1`,
          [email]
        );
        if (uRes.rows.length > 0) {
          const matchedUser = uRes.rows[0] as User;
          await client.query(
            `UPDATE users
             SET firebase_uid = COALESCE(firebase_uid, $2),
                 auth_provider = CASE WHEN auth_provider = 'legacy_phone' THEN COALESCE($3, auth_provider) ELSE auth_provider END,
                 display_name = COALESCE(display_name, $4)
             WHERE id = $1`,
            [matchedUser.id, firebaseUid, authProvider ?? null, displayName ?? null]
          );
          uRes = await client.query('SELECT * FROM users WHERE id = $1', [matchedUser.id]);
        }
      }
      if (uRes.rows.length === 0) return null;
      const user = uRes.rows[0] as User;

      const tRes = await client.query('SELECT * FROM tenants WHERE id = $1', [user.tenant_id]);
      if (tRes.rows.length === 0) return null;
      const tenant = this.mapTenant(tRes.rows[0]);

      const bRes = await client.query(
        'SELECT id FROM branches WHERE tenant_id = $1 AND is_default = true LIMIT 1',
        [tenant.id]
      );
      const rRes = await client.query(
        'SELECT id FROM registers WHERE tenant_id = $1 AND is_default = true LIMIT 1',
        [tenant.id]
      );
      if (bRes.rows.length === 0 || rRes.rows.length === 0) return null;

      return {
        user,
        tenant,
        branch_id: String(bRes.rows[0].id),
        register_id: String(rRes.rows[0].id)
      };
    });
  }

  async createWebSession(input: {
    tenant_id: string;
    branch_id: string;
    register_id: string;
    user_id: string;
    refresh_token_hash: string;
  }): Promise<WebSession> {
    return this.withTenantTx(input.tenant_id, async (client) => {
      const res = await client.query(
        `INSERT INTO web_sessions (tenant_id, branch_id, register_id, user_id, refresh_token_hash)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [
          input.tenant_id,
          input.branch_id,
          input.register_id,
          input.user_id,
          input.refresh_token_hash
        ]
      );
      const r = res.rows[0];
      return {
        id: String(r.id),
        tenant_id: String(r.tenant_id),
        branch_id: String(r.branch_id),
        register_id: String(r.register_id),
        user_id: String(r.user_id),
        refresh_token_hash: r.refresh_token_hash ? String(r.refresh_token_hash) : null,
        is_revoked: Boolean(r.is_revoked),
        revoked_at: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
        last_seen_at: r.last_seen_at ? new Date(String(r.last_seen_at)).toISOString() : null,
        created_at: new Date(String(r.created_at)).toISOString()
      };
    });
  }

  async getWebSessionByRefreshTokenHash(refreshTokenHash: string): Promise<{
    session: WebSession;
    is_superadmin: boolean;
    email: string | null;
    owner_phone: string | null;
  } | null> {
    return this.withSystemTx(async (client) => {
      const res = await client.query(
        `SELECT ws.*, u.is_superadmin, u.email, u.phone AS owner_phone FROM web_sessions ws
         JOIN users u ON u.id = ws.user_id
         WHERE ws.refresh_token_hash = $1 LIMIT 1`,
        [refreshTokenHash]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        session: {
          id: String(r.id),
          tenant_id: String(r.tenant_id),
          branch_id: String(r.branch_id),
          register_id: String(r.register_id),
          user_id: String(r.user_id),
          refresh_token_hash: r.refresh_token_hash ? String(r.refresh_token_hash) : null,
          is_revoked: Boolean(r.is_revoked),
          revoked_at: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
          last_seen_at: r.last_seen_at ? new Date(String(r.last_seen_at)).toISOString() : null,
          created_at: new Date(String(r.created_at)).toISOString()
        },
        is_superadmin: Boolean(r.is_superadmin),
        email: r.email ? String(r.email) : null,
        owner_phone: r.owner_phone ? String(r.owner_phone) : null
      };
    });
  }

  async rotateWebSessionRefreshToken(
    sessionId: string,
    newRefreshTokenHash: string
  ): Promise<void> {
    await this.withSystemTx(async (client) => {
      await client.query(
        'UPDATE web_sessions SET refresh_token_hash = $2, last_seen_at = NOW() WHERE id = $1',
        [sessionId, newRefreshTokenHash]
      );
    });
  }

  async isWebSessionRevoked(sessionId: string): Promise<boolean> {
    return this.withSystemTx(async (client) => {
      const res = await client.query('SELECT is_revoked FROM web_sessions WHERE id = $1', [
        sessionId
      ]);
      if (res.rows.length === 0) return true;
      return Boolean(res.rows[0].is_revoked);
    });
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
    return this.withTenantTx(input.tenant_id, async (client) => {
      const res = await client.query(
        `INSERT INTO pairing_codes (
          tenant_id, branch_id, register_id, code_hash, created_by_device_id, created_by_user_id, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          input.tenant_id,
          input.branch_id,
          input.register_id,
          input.code_hash,
          input.created_by_device_id,
          input.created_by_user_id ?? null,
          input.expires_at
        ]
      );
      return res.rows[0] as PairingCode;
    });
  }

  async consumePairingCodeAndCreateWorker(
    input: ConsumePairingInput
  ): Promise<ConsumePairingResult> {
    return this.withSystemTx(async (client) => {
      const pcRes = await client.query(
        'SELECT * FROM pairing_codes WHERE code_hash = $1 FOR UPDATE',
        [input.code_hash]
      );
      if (pcRes.rows.length === 0) return { status: 'invalid' };
      const pc = pcRes.rows[0];
      if (pc.used_at) return { status: 'used' };
      if (new Date(pc.expires_at).getTime() <= Date.now()) return { status: 'expired' };

      const countRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM devices
         WHERE tenant_id = $1 AND role = 'worker_speaker' AND is_revoked = false`,
        [pc.tenant_id]
      );
      if (Number(countRes.rows[0].cnt) >= input.max_workers) {
        return { status: 'max_workers_reached' };
      }

      const tRes = await client.query('SELECT * FROM tenants WHERE id = $1', [pc.tenant_id]);
      if (tRes.rows.length === 0) return { status: 'invalid' };
      const tenant = this.mapTenant(tRes.rows[0]);

      const dRes = await client.query(
        `INSERT INTO devices (
          tenant_id, branch_id, register_id, role, device_name,
          android_id_hash, refresh_token_hash, last_seen_at
        ) VALUES ($1, $2, $3, 'worker_speaker', $4, $5, $6, NOW()) RETURNING *`,
        [
          pc.tenant_id,
          pc.branch_id,
          pc.register_id,
          input.device_name,
          input.android_id_hash,
          input.refresh_token_hash
        ]
      );
      const device = this.mapDevice(dRes.rows[0]);

      await client.query(
        'UPDATE pairing_codes SET used_at = NOW(), used_by_device_id = $2 WHERE id = $1',
        [pc.id, device.id]
      );

      return { status: 'ok', tenant, device };
    });
  }

  async consumeNonce(deviceId: string, nonce: string, ttlSeconds: number): Promise<boolean> {
    const key = `nonce:${deviceId}:${nonce}`;
    const ok = await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX');
    return ok === 'OK';
  }

  async getRateLimitCount(key: string): Promise<number> {
    const val = await this.redis.get(`rl:${key}`);
    return val ? Number.parseInt(val, 10) || 0 : 0;
  }

  async incrementRateLimit(key: string, windowSeconds: number): Promise<number> {
    const rKey = `rl:${key}`;
    const count = await this.redis.incr(rKey);
    if (count === 1) {
      await this.redis.expire(rKey, windowSeconds);
    }
    return count;
  }

  async clearRateLimit(key: string): Promise<void> {
    await this.redis.del(`rl:${key}`);
  }

  async setEphemeralSecurityCode(
    paymentId: string,
    code: string,
    ttlSeconds = 1800
  ): Promise<void> {
    await this.redis.setex(`sec_code:${paymentId}`, ttlSeconds, code);
  }

  async getEphemeralSecurityCode(paymentId: string): Promise<string | null> {
    return this.redis.get(`sec_code:${paymentId}`);
  }

  async ingestPayment(input: IngestPaymentInput): Promise<IngestPaymentResult> {
    const nowMs = input.now_ms ?? Date.now();
    return this.withTenantTx(input.tenant_id, async (client) => {
      const tRes = await client.query('SELECT * FROM tenants WHERE id = $1 FOR UPDATE', [
        input.tenant_id
      ]);
      if (tRes.rows.length === 0) throw new Error('Tenant not found');
      const tenant = this.mapTenant(tRes.rows[0]);

      // Layer 1: client_event_id idempotency
      const cRes = await client.query(
        'SELECT * FROM payments WHERE tenant_id = $1 AND client_event_id = $2',
        [input.tenant_id, input.client_event_id]
      );
      if (cRes.rows.length > 0) {
        return {
          payment: this.mapPayment(cRes.rows[0]),
          is_duplicate: true,
          duplicate_reason: 'duplicate_client_event',
          relayed: false,
          reason: 'duplicate_client_event',
          trial_just_started: false,
          tenant_status: tenant.status,
          show_security_code: tenant.settings.show_security_code
        };
      }

      // Layer 2: Exact Android notification
      const nRes = await client.query(
        `SELECT * FROM payments
         WHERE tenant_id = $1 AND notification_key_hash = $2 AND occurred_at_ms = $3 AND text_hash = $4`,
        [input.tenant_id, input.notification_key_hash, input.occurred_at_ms, input.text_hash]
      );
      if (nRes.rows.length > 0) {
        return {
          payment: this.mapPayment(nRes.rows[0]),
          is_duplicate: true,
          duplicate_reason: 'duplicate_notification',
          relayed: false,
          reason: 'duplicate_notification',
          trial_just_started: false,
          tenant_status: tenant.status,
          show_security_code: tenant.settings.show_security_code
        };
      }

      // Layer 3: Business fingerprint dedup
      const fpKey = `fp:${input.tenant_id}:${input.content_fingerprint}`;
      const cachedTsStr = await this.redis.get(fpKey);
      if (cachedTsStr !== null) {
        const prevTs = Number(cachedTsStr);
        if (input.has_security_code || Math.abs(input.occurred_at_ms - prevTs) <= 5000) {
          const prevRes = await client.query(
            `SELECT * FROM payments WHERE tenant_id = $1 AND content_fingerprint = $2
             ORDER BY created_at DESC LIMIT 1`,
            [input.tenant_id, input.content_fingerprint]
          );
          if (prevRes.rows.length > 0) {
            return {
              payment: this.mapPayment(prevRes.rows[0]),
              is_duplicate: true,
              duplicate_reason: input.has_security_code
                ? 'duplicate_fingerprint'
                : 'duplicate_fingerprint_window',
              relayed: false,
              reason: input.has_security_code
                ? 'duplicate_fingerprint'
                : 'duplicate_fingerprint_window',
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
        const schedule = checkRelaySchedule(tenant.settings, nowMs);
        if (tenant.status === 'suspended' || !schedule.allowed) {
          relayed = false;
          reason = tenant.status === 'suspended' ? 'subscription_expired' : schedule.reason;
        }
      } else {
        if (tenant.status === 'onboarding') {
          const trialStart = new Date(nowMs);
          const trialEnd = new Date(nowMs + input.trial_days * 24 * 60 * 60 * 1000);
          await client.query(
            `UPDATE tenants SET status = 'trial', trial_started_at = $2, trial_ends_at = $3, updated_at = NOW()
             WHERE id = $1`,
            [tenant.id, trialStart.toISOString(), trialEnd.toISOString()]
          );
          await client.query(
            `INSERT INTO subscriptions (
              tenant_id, plan_code, status, period_start, period_end, payment_method, notes
            ) VALUES ($1, 'pilot_trial', 'trialing', $2, $3, 'trial_auto', 'Auto-started on first detected payment')`,
            [tenant.id, trialStart.toISOString(), trialEnd.toISOString()]
          );
          tenant.status = 'trial';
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

      const pRes = await client.query(
        `INSERT INTO payments (
          tenant_id, branch_id, register_id, source_device_id, provider,
          amount_cents, currency, sender_name, has_security_code, occurred_at_ms,
          client_event_id, notification_key_hash, text_hash, content_fingerprint,
          is_grouped_summary, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        RETURNING *`,
        [
          input.tenant_id,
          input.branch_id,
          input.register_id,
          input.source_device_id,
          input.provider,
          input.amount_cents,
          input.currency,
          input.sender_name,
          input.has_security_code,
          input.occurred_at_ms,
          input.client_event_id,
          input.notification_key_hash,
          input.text_hash,
          input.content_fingerprint,
          input.is_grouped_summary,
          status
        ]
      );

      const ttlSec = input.has_security_code ? 600 : 60;
      await this.redis.setex(fpKey, ttlSec, String(input.occurred_at_ms));

      return {
        payment: this.mapPayment(pRes.rows[0]),
        is_duplicate: false,
        relayed,
        reason,
        trial_just_started: trialJustStarted,
        tenant_status: tenant.status,
        show_security_code: tenant.settings.show_security_code
      };
    });
  }

  async getWorkerTodayPayments(
    tenantId: string,
    registerId: string,
    sinceTs: number,
    todayStartMs: number
  ): Promise<Payment[]> {
    const floorTs = Math.max(sinceTs, todayStartMs - 1);
    return this.withTenantTx(tenantId, async (client) => {
      const res = await client.query(
        `SELECT * FROM payments
         WHERE tenant_id = $1 AND register_id = $2 AND occurred_at_ms > $3
           AND status IN ('confirmed', 'summary_ignored')
         ORDER BY occurred_at_ms DESC LIMIT 100`,
        [tenantId, registerId, floorTs]
      );
      return res.rows.map((r) => this.mapPayment(r));
    });
  }

  async getOwnerPaymentsSummary(
    tenantId: string,
    nowMs = Date.now()
  ): Promise<OwnerSummaryResult> {
    const todayStart = getLimaStartOfDayMs(nowMs);
    const yesterday = getLimaYesterdayRangeMs(nowMs);
    const last7Start = getLimaLast7DaysStartMs(nowMs);

    return this.withTenantTx(tenantId, async (client) => {
      const tRes = await client.query(
        'SELECT status, trial_ends_at, settings FROM tenants WHERE id = $1',
        [tenantId]
      );
      if (tRes.rows.length === 0) throw new Error('Tenant not found');
      const tenantRow = tRes.rows[0];
      const settings = tenantRow.settings as TenantSettings;

      const aggRes = await client.query(
        `SELECT
          COALESCE(SUM(CASE WHEN occurred_at_ms >= $2 THEN amount_cents ELSE 0 END), 0)::bigint AS today_cents,
          COALESCE(SUM(CASE WHEN occurred_at_ms >= $3 AND occurred_at_ms < $4 THEN amount_cents ELSE 0 END), 0)::bigint AS yesterday_cents,
          COALESCE(SUM(CASE WHEN occurred_at_ms >= $5 THEN amount_cents ELSE 0 END), 0)::bigint AS last_7_days_cents
         FROM payments
         WHERE tenant_id = $1 AND is_grouped_summary = false AND status IN ('confirmed', 'suppressed_expired')`,
        [tenantId, todayStart, yesterday.startMs, yesterday.endMs, last7Start]
      );

      const recRes = await client.query(
        `SELECT id, provider, amount_cents, currency, sender_name, has_security_code, occurred_at_ms, status, is_grouped_summary
         FROM payments WHERE tenant_id = $1
         ORDER BY occurred_at_ms DESC LIMIT 20`,
        [tenantId]
      );

      const showSec = Boolean(settings?.show_security_code);
      const recent_payments = await Promise.all(
        recRes.rows.map(async (r) => {
          const id = String(r.id);
          const secCode =
            showSec && Boolean(r.has_security_code)
              ? await this.getEphemeralSecurityCode(id)
              : null;
          return {
            id,
            provider: String(r.provider),
            amount_cents: Number(r.amount_cents),
            currency: String(r.currency).trim(),
            sender_name: String(r.sender_name),
            security_code: secCode,
            occurred_at_ms: Number(r.occurred_at_ms),
            status: r.status as PaymentStatus,
            is_grouped_summary: Boolean(r.is_grouped_summary)
          };
        })
      );

      return {
        today_cents: Number(aggRes.rows[0].today_cents),
        yesterday_cents: Number(aggRes.rows[0].yesterday_cents),
        last_7_days_cents: Number(aggRes.rows[0].last_7_days_cents),
        trial_ends_at: tenantRow.trial_ends_at
          ? new Date(String(tenantRow.trial_ends_at)).toISOString()
          : null,
        subscription_status: tenantRow.status,
        settings,
        recent_payments
      };
    });
  }

  async updateSubscriptionAdmin(
    tenantId: string,
    input: UpdateSubscriptionInput
  ): Promise<{ tenant: Tenant; subscription: Subscription } | null> {
    return this.withSystemTx(async (client) => {
      const tRes = await client.query('SELECT * FROM tenants WHERE id = $1 FOR UPDATE', [
        tenantId
      ]);
      if (tRes.rows.length === 0) return null;

      const sRes = await client.query(
        'SELECT * FROM subscriptions WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1',
        [tenantId]
      );
      const latest = sRes.rows[0];
      const now = new Date();
      const days = input.days ?? 30;

      let newPeriodEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      if (input.action === 'extend' && latest) {
        const curEndMs = new Date(String(latest.period_end)).getTime();
        const baseMs = curEndMs > now.getTime() ? curEndMs : now.getTime();
        newPeriodEnd = new Date(baseMs + days * 24 * 60 * 60 * 1000);
      }

      const nextTenantStatus = input.action === 'suspend' ? 'suspended' : 'active';
      const nextSubStatus = input.action === 'suspend' ? 'expired' : 'active';
      if (input.action === 'suspend' && latest) {
        newPeriodEnd = new Date(String(latest.period_end));
      }

      const updRes = await client.query(
        'UPDATE tenants SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
        [tenantId, nextTenantStatus]
      );
      const tenant = this.mapTenant(updRes.rows[0]);

      const graceUntil = new Date(newPeriodEnd.getTime() + input.grace_hours * 3600 * 1000);
      const insSub = await client.query(
        `INSERT INTO subscriptions (
          tenant_id, plan_code, status, period_start, period_end, grace_until,
          payment_method, external_ref, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, 'manual_yape', $7, $8) RETURNING *`,
        [
          tenantId,
          input.plan_code ?? latest?.plan_code ?? 'pilot_basic',
          nextSubStatus,
          now.toISOString(),
          newPeriodEnd.toISOString(),
          graceUntil.toISOString(),
          input.payment_ref ?? null,
          input.notes ?? null
        ]
      );

      return { tenant, subscription: insSub.rows[0] as Subscription };
    });
  }

  async evaluateSubscriptionsWatchdog(
    nowMs: number,
    graceHours: number
  ): Promise<WatchdogTransition[]> {
    const inNightWindow = isInLimaNightSuspensionWindow(nowMs);
    const nowIso = new Date(nowMs).toISOString();

    return this.withSystemTx(async (client) => {
      const transitions: WatchdogTransition[] = [];
      const tRes = await client.query(
        `SELECT t.*,
          (SELECT json_agg(r.id) FROM registers r WHERE r.tenant_id = t.id) AS register_ids
         FROM tenants t
         WHERE t.status IN ('trial', 'active', 'past_due')
         FOR UPDATE OF t`
      );

      for (const row of tRes.rows) {
        const tenant = this.mapTenant(row);
        const registerIds = Array.isArray(row.register_ids)
          ? (row.register_ids as unknown[]).map(String)
          : [];

        const sRes = await client.query(
          'SELECT * FROM subscriptions WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1',
          [tenant.id]
        );
        const latest = sRes.rows[0];

        if (tenant.status === 'trial' && tenant.trial_ends_at) {
          const endMs = Date.parse(tenant.trial_ends_at);
          if (Number.isFinite(endMs) && nowMs >= endMs) {
            const graceUntil = new Date(endMs + graceHours * 3600 * 1000).toISOString();
            await client.query(
              `UPDATE tenants SET status = 'past_due', updated_at = $2 WHERE id = $1`,
              [tenant.id, nowIso]
            );
            if (latest) {
              await client.query(
                `UPDATE subscriptions SET status = 'past_due', grace_until = $2, updated_at = $3 WHERE id = $1`,
                [latest.id, graceUntil, nowIso]
              );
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
          const endMs = new Date(String(latest.period_end)).getTime();
          if (Number.isFinite(endMs) && nowMs >= endMs) {
            const graceUntil = latest.grace_until
              ? new Date(String(latest.grace_until)).toISOString()
              : new Date(endMs + graceHours * 3600 * 1000).toISOString();
            await client.query(
              `UPDATE tenants SET status = 'past_due', updated_at = $2 WHERE id = $1`,
              [tenant.id, nowIso]
            );
            await client.query(
              `UPDATE subscriptions SET status = 'past_due', grace_until = $2, updated_at = $3 WHERE id = $1`,
              [latest.id, graceUntil, nowIso]
            );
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
            ? new Date(String(latest.grace_until)).getTime()
            : tenant.trial_ends_at
              ? Date.parse(tenant.trial_ends_at) + graceHours * 3600 * 1000
              : nowMs;
          if (Number.isFinite(graceMs) && nowMs >= graceMs) {
            await client.query(
              `UPDATE tenants SET status = 'suspended', updated_at = $2 WHERE id = $1`,
              [tenant.id, nowIso]
            );
            if (latest) {
              await client.query(
                `UPDATE subscriptions SET status = 'expired', updated_at = $2 WHERE id = $1`,
                [latest.id, nowIso]
              );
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
    });
  }

  async upsertHeartbeat(hb: HeartbeatSnapshot, ttlSeconds = 210): Promise<void> {
    if (hb.role !== 'owner_web') {
      await this.withTenantTx(hb.tenant_id, async (client) => {
        await client.query('UPDATE devices SET last_seen_at = $2 WHERE id = $1 AND tenant_id = $3', [
          hb.device_id,
          hb.last_seen_at,
          hb.tenant_id
        ]);
      });
    }
    const serialized = JSON.stringify(hb);
    await this.redis.setex(`hb:device:${hb.device_id}`, ttlSeconds, serialized);
    if (hb.role === 'owner_listener') {
      await this.redis.setex(
        `hb:owner:${hb.tenant_id}:${hb.register_id}`,
        ttlSeconds,
        serialized
      );
    }
  }

  async getDeviceHeartbeats(deviceIds: string[]): Promise<Map<string, HeartbeatSnapshot>> {
    const out = new Map<string, HeartbeatSnapshot>();
    if (deviceIds.length === 0) return out;
    const keys = deviceIds.map((id) => `hb:device:${id}`);
    const values = await this.redis.mget(keys);
    for (let i = 0; i < deviceIds.length; i++) {
      const raw = values[i];
      if (raw) {
        out.set(deviceIds[i], JSON.parse(raw) as HeartbeatSnapshot);
      }
    }
    return out;
  }

  async getOwnerHeartbeat(
    tenantId: string,
    registerId: string
  ): Promise<HeartbeatSnapshot | null> {
    const raw = await this.redis.get(`hb:owner:${tenantId}:${registerId}`);
    return raw ? (JSON.parse(raw) as HeartbeatSnapshot) : null;
  }

  async getAllOwnerHeartbeats(): Promise<HeartbeatSnapshot[]> {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [nextCursor, batch] = await this.redis.scan(cursor, 'MATCH', 'hb:owner:*', 'COUNT', 200);
      cursor = nextCursor;
      keys.push(...batch);
    } while (cursor !== '0');

    if (keys.length === 0) return [];
    const values = await this.redis.mget(keys);
    const out: HeartbeatSnapshot[] = [];
    for (const v of values) {
      if (v) out.push(JSON.parse(v) as HeartbeatSnapshot);
    }
    return out;
  }

  async getRegexBundle(): Promise<RegexBundle> {
    const cached = await this.redis.get(REGEX_CACHE_KEY);
    if (cached) {
      return JSON.parse(cached) as RegexBundle;
    }

    const bundle = await this.withSystemTx(async (client) => {
      const pkgRes = await client.query(
        'SELECT package_name, provider, cert_sha256s FROM allowed_packages WHERE is_active = true'
      );
      const ignRes = await client.query(
        'SELECT pattern FROM regex_ignore_patterns WHERE is_active = true'
      );
      const rulesRes = await client.query(
        'SELECT * FROM regex_rules WHERE is_active = true ORDER BY priority ASC'
      );
      const rules: RegexRule[] = rulesRes.rows.map((r) => ({
        id: String(r.id),
        version: Number(r.version),
        provider: String(r.provider),
        package_name: String(r.package_name),
        pattern: String(r.pattern),
        groups_map: r.groups_map as Record<string, string | number>,
        priority: Number(r.priority),
        min_app_version: String(r.min_app_version),
        is_active: Boolean(r.is_active),
        created_at: new Date(String(r.created_at)).toISOString()
      }));
      const version = rules.reduce((m, r) => Math.max(m, r.version), 1);
      return {
        version,
        allowed_packages: pkgRes.rows as AllowedPackage[],
        ignore_patterns: ignRes.rows.map((r) => String(r.pattern)),
        rules
      };
    });

    await this.redis.setex(REGEX_CACHE_KEY, 60, JSON.stringify(bundle));
    return bundle;
  }

  async listRegexAdmin(): Promise<RegexBundle> {
    return this.withSystemTx(async (client) => {
      const pkgRes = await client.query(
        'SELECT package_name, provider, cert_sha256s FROM allowed_packages WHERE is_active = true'
      );
      const ignRes = await client.query(
        'SELECT pattern FROM regex_ignore_patterns WHERE is_active = true'
      );
      const rulesRes = await client.query(
        'SELECT * FROM regex_rules ORDER BY version DESC, priority ASC'
      );
      const rules: RegexRule[] = rulesRes.rows.map((r) => ({
        id: String(r.id),
        version: Number(r.version),
        provider: String(r.provider),
        package_name: String(r.package_name),
        pattern: String(r.pattern),
        groups_map: r.groups_map as Record<string, string | number>,
        priority: Number(r.priority),
        min_app_version: String(r.min_app_version),
        is_active: Boolean(r.is_active),
        created_at: new Date(String(r.created_at)).toISOString()
      }));
      const version = rules.reduce((m, r) => Math.max(m, r.version), 1);
      return {
        version,
        allowed_packages: pkgRes.rows as AllowedPackage[],
        ignore_patterns: ignRes.rows.map((r) => String(r.pattern)),
        rules
      };
    });
  }

  async createRegexRule(input: {
    provider: string;
    package_name: string;
    pattern: string;
    groups_map: Record<string, string | number>;
    priority: number;
    is_active?: boolean;
  }): Promise<RegexRule> {
    return this.withSystemTx(async (client) => {
      const maxRes = await client.query('SELECT COALESCE(MAX(version), 0)::int AS v FROM regex_rules');
      const nextVersion = Number(maxRes.rows[0].v) + 1;
      const res = await client.query(
        `INSERT INTO regex_rules (version, provider, package_name, pattern, groups_map, priority, is_active)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7) RETURNING *`,
        [
          nextVersion,
          input.provider,
          input.package_name,
          input.pattern,
          JSON.stringify(input.groups_map),
          input.priority,
          input.is_active ?? true
        ]
      );
      const r = res.rows[0];
      await this.redis.del(REGEX_CACHE_KEY);
      return {
        id: String(r.id),
        version: Number(r.version),
        provider: String(r.provider),
        package_name: String(r.package_name),
        pattern: String(r.pattern),
        groups_map: r.groups_map as Record<string, string | number>,
        priority: Number(r.priority),
        min_app_version: String(r.min_app_version),
        is_active: Boolean(r.is_active),
        created_at: new Date(String(r.created_at)).toISOString()
      };
    });
  }

  async addAuditLog(entry: {
    tenant_id: string | null;
    actor_type: string;
    actor_id: string;
    action: string;
    metadata?: Record<string, unknown>;
    ip?: string | null;
  }): Promise<void> {
    await this.withSystemTx(async (client) => {
      await client.query(
        `INSERT INTO audit_logs (tenant_id, actor_type, actor_id, action, metadata, ip)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          entry.tenant_id,
          entry.actor_type,
          entry.actor_id,
          entry.action,
          JSON.stringify(entry.metadata ?? {}),
          entry.ip ?? null
        ]
      );
    });
  }

  async listAuditLogs(filter: {
    tenant_id?: string;
    action?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: AuditLog[]; total: number }> {
    return this.withSystemTx(async (client) => {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (filter.tenant_id) {
        params.push(filter.tenant_id);
        clauses.push(`a.tenant_id = $${params.length}`);
      }
      if (filter.action) {
        params.push(`%${filter.action}%`);
        clauses.push(`a.action ILIKE $${params.length}`);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const countRes = await client.query(
        `SELECT COUNT(*)::int AS total FROM audit_logs a ${where}`,
        params
      );
      const limit = filter.limit ?? 50;
      const offset = filter.offset ?? 0;
      params.push(limit, offset);
      const rowsRes = await client.query(
        `SELECT a.*, t.business_name FROM audit_logs a
         LEFT JOIN tenants t ON t.id = a.tenant_id
         ${where}
         ORDER BY a.created_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return {
        items: rowsRes.rows.map((r) => ({
          id: Number(r.id),
          tenant_id: r.tenant_id ? String(r.tenant_id) : null,
          business_name: r.business_name ? String(r.business_name) : null,
          actor_type: String(r.actor_type),
          actor_id: String(r.actor_id),
          action: String(r.action),
          metadata: (r.metadata as Record<string, unknown>) ?? {},
          ip: r.ip ? String(r.ip) : null,
          created_at: new Date(String(r.created_at)).toISOString()
        })),
        total: Number(countRes.rows[0].total)
      };
    });
  }

  async publishRealtime(channel: string, msg: RealtimeMessage): Promise<void> {
    await this.redis.publish(`${RT_CHANNEL_PREFIX}${channel}`, JSON.stringify(msg));
  }

  async subscribeRealtime(
    handler: (channel: string, msg: RealtimeMessage) => void
  ): Promise<() => Promise<void>> {
    await this.subRedis.psubscribe(`${RT_CHANNEL_PREFIX}*`);
    const listener = (_pattern: string, fullChannel: string, message: string) => {
      const channel = fullChannel.startsWith(RT_CHANNEL_PREFIX)
        ? fullChannel.slice(RT_CHANNEL_PREFIX.length)
        : fullChannel;
      try {
        handler(channel, JSON.parse(message) as RealtimeMessage);
      } catch {
        // Ignore malformed messages
      }
    };
    this.subRedis.on('pmessage', listener);
    return async () => {
      this.subRedis.off('pmessage', listener);
      await this.subRedis.punsubscribe(`${RT_CHANNEL_PREFIX}*`);
    };
  }
}
