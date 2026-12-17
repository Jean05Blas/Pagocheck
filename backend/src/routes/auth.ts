import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { createAuthHooks } from '../middleware/auth.js';
import type { BackendStore } from '../store/store.js';
import {
  encryptSecret,
  generateDeviceSecret,
  generateRefreshToken,
  hashPin,
  sha256Hex,
  signAccessToken,
  timingSafeEqualStr,
  verifyPin
} from '../utils/crypto.js';

const registerOwnerSchema = z.object({
  business_name: z.string().trim().min(2).max(120),
  owner_phone: z.string().trim().min(6).max(20),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits'),
  device_name: z.string().trim().min(1).max(100),
  android_id_hash: z.string().trim().min(8).max(128),
  invite_code: z.string().trim().optional()
});

const webLoginSchema = z.object({
  owner_phone: z.string().trim().min(6).max(20),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits')
});

const adminUnlockSchema = z.object({
  admin_key: z.string().trim().min(1).max(256)
});

const refreshSchema = z.object({
  refresh_token: z.string().min(16)
});

const pairWorkerSchema = z.object({
  code: z.string().trim().min(4).max(16),
  device_name: z.string().trim().min(1).max(100),
  android_id_hash: z.string().trim().min(8).max(128)
});

export async function registerAuthRoutes(
  app: FastifyInstance,
  config: AppConfig,
  store: BackendStore,
  auth: ReturnType<typeof createAuthHooks>
): Promise<void> {
  app.post('/v1/auth/owner/register', async (request, reply) => {
    const parsed = registerOwnerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }
    const { business_name, owner_phone, pin, device_name, android_id_hash, invite_code } =
      parsed.data;

    if (config.ownerInviteCode) {
      if (!invite_code || !timingSafeEqualStr(invite_code, config.ownerInviteCode)) {
        return reply.code(403).send({ error: 'Código de invitación inválido o requerido' });
      }
    }

    const normalizedPhone = owner_phone.replace(/\s+/g, '');
    const isSuperAdmin = config.adminOwnerPhones.includes(normalizedPhone);

    const deviceSecret = generateDeviceSecret();
    const deviceSecretEnc = encryptSecret(deviceSecret, config.masterEncryptionKey);
    const refreshToken = generateRefreshToken();
    const refreshTokenHash = sha256Hex(refreshToken);

    try {
      const { tenant, branch, register, device } = await store.registerOwner({
        business_name,
        owner_phone: normalizedPhone,
        pin_hash: hashPin(pin),
        is_superadmin: isSuperAdmin,
        device_name,
        android_id_hash,
        device_secret_enc: deviceSecretEnc,
        refresh_token_hash: refreshTokenHash
      });

      const accessToken = signAccessToken(
        {
          sub: device.id,
          tid: tenant.id,
          bid: branch.id,
          rid: register.id,
          role: 'owner_listener',
          sid: isSuperAdmin || undefined
        },
        config.jwtSecret
      );

      await store.addAuditLog({
        tenant_id: tenant.id,
        actor_type: 'device',
        actor_id: device.id,
        action: 'tenant.registered',
        metadata: { business_name, device_name, is_superadmin: isSuperAdmin },
        ip: request.ip
      });

      return reply.code(201).send({
        tenant_id: tenant.id,
        branch_id: branch.id,
        register_id: register.id,
        device_id: device.id,
        is_superadmin: isSuperAdmin,
        access_token: accessToken,
        refresh_token: refreshToken,
        device_secret: deviceSecret
      });
    } catch (err: unknown) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 409) {
        return reply.code(409).send({ error: (err as Error).message });
      }
      throw err;
    }
  });

  app.post('/v1/auth/owner/web-login', async (request, reply) => {
    const parsed = webLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }

    const normalizedPhone = parsed.data.owner_phone.replace(/\s+/g, '');
    const rlPhoneKey = `web_login:phone:${normalizedPhone}`;
    const rlIpKey = `web_login:ip:${request.ip}`;

    const [phoneAttempts, ipAttempts] = await Promise.all([
      store.getRateLimitCount(rlPhoneKey),
      store.getRateLimitCount(rlIpKey)
    ]);
    if (phoneAttempts >= 5 || ipAttempts >= 10) {
      reply.header('Retry-After', '300');
      return reply.code(429).send({
        error: 'Demasiados intentos fallidos de acceso. Espera 5 minutos.'
      });
    }

    const found = await store.findOwnerUserByPhone(normalizedPhone);
    if (!found || !verifyPin(parsed.data.pin, found.user.pin_hash)) {
      await Promise.all([
        store.incrementRateLimit(rlPhoneKey, 300),
        store.incrementRateLimit(rlIpKey, 300)
      ]);
      return reply.code(401).send({ error: 'Teléfono o PIN inválido' });
    }

    await Promise.all([store.clearRateLimit(rlPhoneKey), store.clearRateLimit(rlIpKey)]);

    const isSuperAdmin =
      found.user.is_superadmin || config.adminOwnerPhones.includes(normalizedPhone);
    const refreshToken = generateRefreshToken();

    const session = await store.createWebSession({
      tenant_id: found.tenant.id,
      branch_id: found.branch_id,
      register_id: found.register_id,
      user_id: found.user.id,
      refresh_token_hash: sha256Hex(refreshToken)
    });

    const accessToken = signAccessToken(
      {
        sub: session.id,
        tid: found.tenant.id,
        bid: found.branch_id,
        rid: found.register_id,
        role: 'owner_web',
        uid: found.user.id,
        sid: isSuperAdmin || undefined
      },
      config.jwtSecret
    );

    await store.addAuditLog({
      tenant_id: found.tenant.id,
      actor_type: 'owner',
      actor_id: found.user.id,
      action: 'owner.web_login',
      metadata: { session_id: session.id, is_superadmin: isSuperAdmin },
      ip: request.ip
    });

    return reply.send({
      tenant_id: found.tenant.id,
      branch_id: found.branch_id,
      register_id: found.register_id,
      business_name: found.tenant.business_name,
      is_superadmin: isSuperAdmin,
      settings: found.tenant.settings,
      access_token: accessToken,
      refresh_token: refreshToken
    });
  });

  app.post(
    '/v1/auth/admin/unlock',
    {
      preHandler: [
        auth.authenticateJwt,
        auth.requireAnyRole(['owner_listener', 'owner_web'])
      ]
    },
    async (request, reply) => {
      const claims = request.auth!;
      const rlKey = `admin_unlock:${claims.sub}`;
      const attempts = await store.getRateLimitCount(rlKey);
      if (attempts >= 5) {
        reply.header('Retry-After', '300');
        return reply.code(429).send({
          error: 'Demasiados intentos de desbloqueo Admin. Espera 5 minutos.'
        });
      }

      const parsed = adminUnlockSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }

      if (!timingSafeEqualStr(parsed.data.admin_key, config.adminApiKey)) {
        await store.incrementRateLimit(rlKey, 300);
        return reply.code(403).send({ error: 'Admin Key inválida' });
      }

      await store.clearRateLimit(rlKey);

      const adminToken = signAccessToken(
        {
          sub: claims.sub,
          tid: claims.tid,
          bid: claims.bid,
          rid: claims.rid,
          role: claims.role,
          uid: claims.uid,
          sid: claims.sid,
          adm: true
        },
        config.jwtSecret,
        3600
      );

      await store.addAuditLog({
        tenant_id: claims.tid,
        actor_type: claims.role === 'owner_web' ? 'owner' : 'device',
        actor_id: claims.uid ?? claims.sub,
        action: 'admin.unlocked',
        metadata: { role: claims.role },
        ip: request.ip
      });

      return reply.send({
        admin_authorized: true,
        admin_token: adminToken
      });
    }
  );

  app.post('/v1/auth/refresh', async (request, reply) => {
    const parsed = refreshSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }

    const tokenHash = sha256Hex(parsed.data.refresh_token);
    const device = await store.getDeviceByRefreshTokenHash(tokenHash);
    if (device) {
      if (device.is_revoked) {
        return reply.code(401).send({ error: 'Invalid or revoked refresh token' });
      }
      const newRefreshToken = generateRefreshToken();
      await store.rotateDeviceRefreshToken(device.id, sha256Hex(newRefreshToken));

      const accessToken = signAccessToken(
        {
          sub: device.id,
          tid: device.tenant_id,
          bid: device.branch_id,
          rid: device.register_id,
          role: device.role
        },
        config.jwtSecret
      );

      return reply.send({
        access_token: accessToken,
        refresh_token: newRefreshToken
      });
    }

    const webFound = await store.getWebSessionByRefreshTokenHash(tokenHash);
    if (!webFound || webFound.session.is_revoked) {
      return reply.code(401).send({ error: 'Invalid or revoked refresh token' });
    }

    const { session, is_superadmin } = webFound;
    const newRefreshToken = generateRefreshToken();
    await store.rotateWebSessionRefreshToken(session.id, sha256Hex(newRefreshToken));

    const accessToken = signAccessToken(
      {
        sub: session.id,
        tid: session.tenant_id,
        bid: session.branch_id,
        rid: session.register_id,
        role: 'owner_web',
        uid: session.user_id,
        sid: is_superadmin || undefined
      },
      config.jwtSecret
    );

    return reply.send({
      access_token: accessToken,
      refresh_token: newRefreshToken
    });
  });

  app.post('/v1/auth/worker/pair', async (request, reply) => {
    const rlKey = `pair:${request.ip}`;
    const attempts = await store.getRateLimitCount(rlKey);
    if (attempts >= 5) {
      reply.header('Retry-After', '300');
      return reply.code(429).send({
        error: 'Demasiados intentos de vinculación. Espera 5 minutos.'
      });
    }

    const parsed = pairWorkerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }

    const normalizedCode = parsed.data.code.toUpperCase();
    const codeHash = sha256Hex(normalizedCode);
    const refreshToken = generateRefreshToken();

    const result = await store.consumePairingCodeAndCreateWorker({
      code_hash: codeHash,
      device_name: parsed.data.device_name,
      android_id_hash: parsed.data.android_id_hash,
      refresh_token_hash: sha256Hex(refreshToken),
      max_workers: config.maxWorkersPerTenant
    });

    if (result.status !== 'ok') {
      await store.incrementRateLimit(rlKey, 300);
      if (result.status === 'invalid') {
        return reply.code(404).send({ error: 'Código de vinculación inválido' });
      }
      if (result.status === 'used') {
        return reply.code(409).send({ error: 'Código de vinculación ya fue utilizado' });
      }
      if (result.status === 'expired') {
        return reply.code(410).send({ error: 'Código de vinculación expirado' });
      }
      return reply.code(403).send({ error: 'Límite máximo de trabajadores alcanzado' });
    }

    await store.clearRateLimit(rlKey);
    const { tenant, device } = result;
    const accessToken = signAccessToken(
      {
        sub: device.id,
        tid: tenant.id,
        bid: device.branch_id,
        rid: device.register_id,
        role: 'worker_speaker'
      },
      config.jwtSecret
    );

    await store.addAuditLog({
      tenant_id: tenant.id,
      actor_type: 'device',
      actor_id: device.id,
      action: 'device.paired',
      metadata: { device_name: device.device_name },
      ip: request.ip
    });

    return reply.code(201).send({
      tenant_id: tenant.id,
      branch_id: device.branch_id,
      register_id: device.register_id,
      device_id: device.id,
      access_token: accessToken,
      refresh_token: refreshToken,
      business_name: tenant.business_name
    });
  });
}
