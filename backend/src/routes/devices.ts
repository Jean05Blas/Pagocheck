import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { createAuthHooks } from '../middleware/auth.js';
import type { RealtimeService } from '../services/realtimeService.js';
import type { BackendStore } from '../store/store.js';
import { generatePairingCode, sha256Hex } from '../utils/crypto.js';

const pairingBodySchema = z.object({
  pin: z.string().regex(/^\d{4}$/)
});

const patchSettingsSchema = z.object({
  pin: z.string().regex(/^\d{4}$/),
  active_hours: z
    .object({
      enabled: z.boolean(),
      days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
      start_hhmm: z.string().regex(/^\d{2}:\d{2}$/),
      end_hhmm: z.string().regex(/^\d{2}:\d{2}$/)
    })
    .optional(),
  show_security_code: z.boolean().optional(),
  quick_pause_until: z.string().datetime().nullable().optional()
});

const heartbeatSchema = z.object({
  battery_pct: z.number().int().min(0).max(100),
  network_type: z.string().trim().min(1).max(32),
  nls_connected: z.boolean(),
  volume_zero: z.boolean().optional(),
  bt_connected: z.boolean().optional()
});

const fcmTokenSchema = z.object({
  fcm_token: z.string().trim().min(10).max(512)
});

export async function registerDeviceRoutes(
  app: FastifyInstance,
  _config: AppConfig,
  store: BackendStore,
  realtime: RealtimeService,
  auth: ReturnType<typeof createAuthHooks>
): Promise<void> {
  const anyOwner = auth.requireAnyRole(['owner_listener', 'owner_web']);

  app.post(
    '/v1/pairing-codes',
    {
      preHandler: [
        auth.authenticateJwt,
        anyOwner,
        auth.verifyHmacIfListener,
        auth.verifyOwnerPin
      ]
    },
    async (request, reply) => {
      const parsed = pairingBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error' });
      }
      const claims = request.auth!;
      const code = generatePairingCode(6);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      await store.createPairingCode({
        tenant_id: claims.tid,
        branch_id: claims.bid,
        register_id: claims.rid,
        code_hash: sha256Hex(code),
        created_by_device_id: claims.role === 'owner_listener' ? claims.sub : null,
        created_by_user_id: claims.uid ?? null,
        expires_at: expiresAt
      });

      await store.addAuditLog({
        tenant_id: claims.tid,
        actor_type: claims.role === 'owner_web' ? 'owner' : 'device',
        actor_id: claims.uid ?? claims.sub,
        action: 'pairing_code.created',
        metadata: { expires_at: expiresAt, via: claims.role },
        ip: request.ip
      });

      return reply.code(201).send({
        code,
        qr_payload: JSON.stringify({ v: 1, code }),
        expires_at: expiresAt
      });
    }
  );

  app.get(
    '/v1/devices',
    { preHandler: [auth.authenticateJwt, anyOwner] },
    async (request) => {
      const devices = await store.listDevicesByTenant(request.auth!.tid);
      return {
        devices: devices.map((d) => ({
          id: d.id,
          role: d.role,
          device_name: d.device_name,
          last_seen_at: d.last_seen_at,
          is_revoked: d.is_revoked,
          revoked_at: d.revoked_at,
          created_at: d.created_at
        }))
      };
    }
  );

  app.delete(
    '/v1/devices/:id',
    {
      preHandler: [
        auth.authenticateJwt,
        anyOwner,
        auth.verifyHmacIfListener,
        auth.verifyOwnerPin
      ]
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const claims = request.auth!;
      if (claims.role === 'owner_listener' && id === claims.sub) {
        return reply.code(400).send({ error: 'Cannot revoke own active owner device' });
      }
      const revoked = await store.revokeDevice(claims.tid, id);
      if (!revoked) {
        return reply.code(404).send({ error: 'Device not found' });
      }

      await realtime.disconnectDevice(id, 4001, 'Device revoked by owner');

      await store.addAuditLog({
        tenant_id: claims.tid,
        actor_type: claims.role === 'owner_web' ? 'owner' : 'device',
        actor_id: claims.uid ?? claims.sub,
        action: 'device.revoked',
        metadata: { revoked_device_id: id, device_name: revoked.device_name },
        ip: request.ip
      });

      return reply.send({ revoked: true, device_id: id });
    }
  );

  app.get(
    '/v1/tenant/settings',
    { preHandler: [auth.authenticateJwt, anyOwner] },
    async (request, reply) => {
      const tenant = await store.getTenantById(request.auth!.tid);
      if (!tenant) {
        return reply.code(404).send({ error: 'Tenant not found' });
      }
      return reply.send({ settings: tenant.settings });
    }
  );

  app.patch(
    '/v1/tenant/settings',
    {
      preHandler: [
        auth.authenticateJwt,
        anyOwner,
        auth.verifyHmacIfListener,
        auth.verifyOwnerPin
      ]
    },
    async (request, reply) => {
      const parsed = patchSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }
      const claims = request.auth!;
      const tenant = await store.getTenantById(claims.tid);
      if (!tenant) {
        return reply.code(404).send({ error: 'Tenant not found' });
      }

      const nextSettings = {
        active_hours: parsed.data.active_hours ?? tenant.settings.active_hours,
        show_security_code:
          parsed.data.show_security_code !== undefined
            ? parsed.data.show_security_code
            : tenant.settings.show_security_code,
        quick_pause_until:
          parsed.data.quick_pause_until !== undefined
            ? parsed.data.quick_pause_until
            : tenant.settings.quick_pause_until
      };

      const updated = await store.updateTenantSettings(claims.tid, nextSettings);

      await store.addAuditLog({
        tenant_id: claims.tid,
        actor_type: claims.role === 'owner_web' ? 'owner' : 'device',
        actor_id: claims.uid ?? claims.sub,
        action: 'tenant.settings_updated',
        metadata: {
          show_security_code: nextSettings.show_security_code,
          active_hours_enabled: nextSettings.active_hours.enabled
        },
        ip: request.ip
      });

      return reply.send({ settings: updated?.settings ?? nextSettings });
    }
  );

  app.post(
    '/v1/devices/heartbeat',
    { preHandler: [auth.authenticateJwt] },
    async (request, reply) => {
      const parsed = heartbeatSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }
      const claims = request.auth!;
      const nowMs = Date.now();
      await store.upsertHeartbeat(
        {
          device_id: claims.sub,
          tenant_id: claims.tid,
          register_id: claims.rid,
          role: claims.role,
          battery_pct: parsed.data.battery_pct,
          network_type: parsed.data.network_type,
          nls_connected: parsed.data.nls_connected,
          volume_zero: parsed.data.volume_zero,
          bt_connected: parsed.data.bt_connected,
          last_seen_at: new Date(nowMs).toISOString(),
          last_seen_ms: nowMs
        },
        210
      );

      if (claims.role === 'owner_listener') {
        const nextStatus = parsed.data.nls_connected ? 'online' : 'listener_down';
        await realtime.recordOwnerHeartbeatTransition(
          claims.tid,
          claims.rid,
          nextStatus,
          parsed.data.nls_connected
        );
      }

      return reply.send({ ok: true, server_time_ms: nowMs });
    }
  );

  app.put(
    '/v1/devices/fcm-token',
    { preHandler: [auth.authenticateJwt] },
    async (request, reply) => {
      const parsed = fcmTokenSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error' });
      }
      const claims = request.auth!;
      await store.updateDeviceFcmToken(claims.tid, claims.sub, parsed.data.fcm_token);
      return reply.send({ ok: true });
    }
  );
}
