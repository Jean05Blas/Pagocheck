import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { createAuthHooks } from '../middleware/auth.js';
import type { FirebaseTokenVerifier } from '../services/firebaseAuthService.js';
import type { RealtimeService } from '../services/realtimeService.js';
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
import { isValidPeruPhone, normalizePeruPhone } from '../utils/phone.js';

const registerOwnerSchema = z.object({
  business_name: z.string().trim().min(2).max(120),
  owner_phone: z.string().trim().min(6).max(24),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits'),
  device_name: z.string().trim().min(1).max(100),
  android_id_hash: z.string().trim().min(8).max(128),
  invite_code: z.string().trim().optional()
});

const webLoginSchema = z.object({
  owner_phone: z.string().trim().min(6).max(24),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits')
});

const firebaseLoginSchema = z.object({
  id_token: z.string().min(10),
  client_type: z.enum(['android', 'web']).default('web'),
  device_name: z.string().trim().min(1).max(100).optional(),
  android_id_hash: z.string().trim().min(8).max(128).optional(),
  replace_listener: z.boolean().optional().default(false)
});

const firebaseRegisterSchema = z.object({
  id_token: z.string().min(10),
  business_name: z.string().trim().min(2).max(120),
  owner_phone: z.string().trim().min(6).max(24),
  pin: z.string().regex(/^\d{4}$/, 'El PIN debe tener exactamente 4 dígitos'),
  invite_code: z.string().trim().optional(),
  client_type: z.enum(['android', 'web']).default('web'),
  device_name: z.string().trim().min(1).max(100).optional(),
  android_id_hash: z.string().trim().min(8).max(128).optional()
});

const adminUnlockSchema = z.object({
  admin_key: z.string().trim().max(256).optional()
});

const adminFirebaseLoginSchema = z.object({
  id_token: z.string().min(10)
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
  realtime: RealtimeService,
  firebaseVerifier: FirebaseTokenVerifier,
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

    const normalizedPhone = normalizePeruPhone(owner_phone);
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

    const normalizedPhone = normalizePeruPhone(parsed.data.owner_phone);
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
      found.user.is_superadmin ||
      config.adminOwnerPhones.includes(normalizedPhone) ||
      (found.user.email ? config.adminEmails.includes(found.user.email.toLowerCase()) : false);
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
        email: found.user.email ?? undefined,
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

  app.post('/v1/auth/owner/firebase-login', async (request, reply) => {
    const parsed = firebaseLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }

    let fbUser;
    try {
      fbUser = await firebaseVerifier.verifyIdToken(parsed.data.id_token);
    } catch {
      return reply.code(401).send({ error: 'Token de Firebase inválido o expirado' });
    }

    const verifiedEmail = fbUser.email_verified ? fbUser.email : null;
    const found = await store.findOwnerByFirebaseOrEmail(
      fbUser.uid,
      verifiedEmail,
      fbUser.sign_in_provider,
      fbUser.name
    );
    if (!found) {
      return reply.send({
        needs_onboarding: true,
        email: fbUser.email,
        display_name: fbUser.name,
        provider: fbUser.sign_in_provider
      });
    }

    const isSuperAdmin =
      found.user.is_superadmin ||
      config.adminOwnerPhones.includes(found.user.phone) ||
      (verifiedEmail ? config.adminEmails.includes(verifiedEmail.toLowerCase()) : false);

    const refreshToken = generateRefreshToken();

    if (parsed.data.client_type === 'web') {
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
          email: fbUser.email ?? undefined,
          sid: isSuperAdmin || undefined
        },
        config.jwtSecret
      );

      await store.addAuditLog({
        tenant_id: found.tenant.id,
        actor_type: 'owner',
        actor_id: found.user.id,
        action: 'owner.firebase_web_login',
        metadata: { provider: fbUser.sign_in_provider, is_superadmin: isSuperAdmin },
        ip: request.ip
      });

      return reply.send({
        needs_onboarding: false,
        tenant_id: found.tenant.id,
        branch_id: found.branch_id,
        register_id: found.register_id,
        business_name: found.tenant.business_name,
        is_superadmin: isSuperAdmin,
        settings: found.tenant.settings,
        access_token: accessToken,
        refresh_token: refreshToken
      });
    }

    // Android client: reconnect or cleanly replace previous owner_listener (NEVER 409)
    const deviceSecret = generateDeviceSecret();
    const deviceSecretEnc = encryptSecret(deviceSecret, config.masterEncryptionKey);

    const { device, revoked_device_ids } = await store.reconnectOrReplaceOwnerListener({
      tenant_id: found.tenant.id,
      branch_id: found.branch_id,
      register_id: found.register_id,
      device_name: parsed.data.device_name ?? 'Android Dueño',
      android_id_hash: parsed.data.android_id_hash ?? fbUser.uid,
      device_secret_enc: deviceSecretEnc,
      refresh_token_hash: sha256Hex(refreshToken),
      replace_listener: parsed.data.replace_listener
    });

    for (const oldId of revoked_device_ids) {
      await realtime.disconnectDevice(oldId, 4001, 'Replaced by new owner login');
    }

    const accessToken = signAccessToken(
      {
        sub: device.id,
        tid: found.tenant.id,
        bid: found.branch_id,
        rid: found.register_id,
        role: 'owner_listener',
        uid: found.user.id,
        email: fbUser.email ?? undefined,
        sid: isSuperAdmin || undefined
      },
      config.jwtSecret
    );

    await store.addAuditLog({
      tenant_id: found.tenant.id,
      actor_type: 'owner',
      actor_id: found.user.id,
      action: 'owner.firebase_android_login',
      metadata: {
        device_id: device.id,
        replaced_devices: revoked_device_ids.length,
        provider: fbUser.sign_in_provider
      },
      ip: request.ip
    });

    return reply.send({
      needs_onboarding: false,
      tenant_id: found.tenant.id,
      branch_id: found.branch_id,
      register_id: found.register_id,
      device_id: device.id,
      business_name: found.tenant.business_name,
      is_superadmin: isSuperAdmin,
      settings: found.tenant.settings,
      access_token: accessToken,
      refresh_token: refreshToken,
      device_secret: deviceSecret
    });
  });

  app.post('/v1/auth/owner/firebase-register', async (request, reply) => {
    const parsed = firebaseRegisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }

    if (config.ownerInviteCode) {
      if (
        !parsed.data.invite_code ||
        !timingSafeEqualStr(parsed.data.invite_code, config.ownerInviteCode)
      ) {
        return reply.code(403).send({ error: 'Código de invitación inválido o requerido' });
      }
    }

    const normalizedPhone = normalizePeruPhone(parsed.data.owner_phone);
    if (!isValidPeruPhone(normalizedPhone)) {
      return reply.code(400).send({
        error: 'Ingresa un número de celular peruano válido (9 dígitos, empieza con 9)'
      });
    }

    let fbUser;
    try {
      fbUser = await firebaseVerifier.verifyIdToken(parsed.data.id_token);
    } catch {
      return reply.code(401).send({ error: 'Token de Firebase inválido o expirado' });
    }

    const verifiedEmail = fbUser.email_verified ? fbUser.email : null;
    const isSuperAdmin =
      config.adminOwnerPhones.includes(normalizedPhone) ||
      (verifiedEmail ? config.adminEmails.includes(verifiedEmail.toLowerCase()) : false);

    const refreshToken = generateRefreshToken();
    const deviceSecret = parsed.data.client_type === 'android' ? generateDeviceSecret() : undefined;
    const deviceSecretEnc = deviceSecret
      ? encryptSecret(deviceSecret, config.masterEncryptionKey)
      : undefined;

    try {
      const regResult = await store.registerOwnerFirebase({
        email: fbUser.email,
        firebase_uid: fbUser.uid,
        auth_provider: fbUser.sign_in_provider,
        display_name: fbUser.name,
        business_name: parsed.data.business_name,
        owner_phone: normalizedPhone,
        pin_hash: hashPin(parsed.data.pin),
        is_superadmin: isSuperAdmin,
        client_type: parsed.data.client_type,
        device_name: parsed.data.device_name,
        android_id_hash: parsed.data.android_id_hash ?? fbUser.uid,
        device_secret_enc: deviceSecretEnc,
        refresh_token_hash: sha256Hex(refreshToken)
      });

      const subId =
        parsed.data.client_type === 'android'
          ? regResult.device!.id
          : regResult.web_session!.id;
      const role = parsed.data.client_type === 'android' ? 'owner_listener' : 'owner_web';

      const accessToken = signAccessToken(
        {
          sub: subId,
          tid: regResult.tenant.id,
          bid: regResult.branch.id,
          rid: regResult.register.id,
          role,
          uid: regResult.user.id,
          email: fbUser.email ?? undefined,
          sid: isSuperAdmin || undefined
        },
        config.jwtSecret
      );

      await store.addAuditLog({
        tenant_id: regResult.tenant.id,
        actor_type: 'owner',
        actor_id: regResult.user.id,
        action: 'tenant.firebase_registered',
        metadata: {
          business_name: regResult.tenant.business_name,
          client_type: parsed.data.client_type,
          provider: fbUser.sign_in_provider
        },
        ip: request.ip
      });

      return reply.code(201).send({
        tenant_id: regResult.tenant.id,
        branch_id: regResult.branch.id,
        register_id: regResult.register.id,
        device_id: regResult.device?.id,
        business_name: regResult.tenant.business_name,
        is_superadmin: isSuperAdmin,
        settings: regResult.tenant.settings,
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

  app.post('/v1/auth/admin/firebase-login', async (request, reply) => {
    const rlKey = `admin_fb_login:${request.ip}`;
    const attempts = await store.getRateLimitCount(rlKey);
    if (attempts >= 5) {
      reply.header('Retry-After', '300');
      return reply.code(429).send({
        error: 'Demasiados intentos de acceso Admin. Espera 5 minutos.'
      });
    }

    const parsed = adminFirebaseLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }

    let fbUser;
    try {
      fbUser = await firebaseVerifier.verifyIdToken(parsed.data.id_token);
    } catch {
      await store.incrementRateLimit(rlKey, 300);
      return reply.code(401).send({ error: 'Token de Firebase inválido o expirado' });
    }

    const verifiedEmail = fbUser.email_verified ? fbUser.email : null;
    const emailAllowed =
      Boolean(verifiedEmail) && config.adminEmails.includes(verifiedEmail!.toLowerCase());
    const foundOwner = await store.findOwnerByFirebaseOrEmail(
      fbUser.uid,
      verifiedEmail,
      fbUser.sign_in_provider,
      fbUser.name
    );
    const isSuper = emailAllowed || Boolean(foundOwner?.user.is_superadmin);

    if (!isSuper) {
      await store.incrementRateLimit(rlKey, 300);
      return reply.code(403).send({
        error: 'Esta cuenta no tiene permisos de SuperAdmin'
      });
    }

    await store.clearRateLimit(rlKey);

    const adminToken = signAccessToken(
      {
        sub: foundOwner?.user.id ?? fbUser.uid,
        tid: foundOwner?.tenant.id ?? '00000000-0000-0000-0000-000000000000',
        bid: foundOwner?.branch_id ?? '00000000-0000-0000-0000-000000000000',
        rid: foundOwner?.register_id ?? '00000000-0000-0000-0000-000000000000',
        role: 'admin_web',
        uid: foundOwner?.user.id,
        email: fbUser.email ?? undefined,
        sid: true,
        adm: true
      },
      config.jwtSecret,
      3600
    );

    await store.addAuditLog({
      tenant_id: foundOwner?.tenant.id ?? null,
      actor_type: 'admin',
      actor_id: fbUser.email ?? fbUser.uid,
      action: 'admin.firebase_login',
      metadata: { provider: fbUser.sign_in_provider },
      ip: request.ip
    });

    return reply.send({
      admin_authorized: true,
      admin_token: adminToken,
      email: fbUser.email,
      display_name: fbUser.name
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

      const emailInAdmins =
        Boolean(claims.email) && config.adminEmails.includes(claims.email!.toLowerCase());
      const authorizedByRole = claims.sid === true || emailInAdmins;
      const providedKey = parsed.data.admin_key;

      if (providedKey) {
        if (!timingSafeEqualStr(providedKey, config.adminApiKey)) {
          await store.incrementRateLimit(rlKey, 300);
          return reply.code(403).send({ error: 'Admin Key inválida' });
        }
      } else if (!authorizedByRole) {
        await store.incrementRateLimit(rlKey, 300);
        return reply.code(403).send({ error: 'Admin Key requerida' });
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
          email: claims.email,
          sid: claims.sid || emailInAdmins || undefined,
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

      let uid: string | undefined;
      let email: string | undefined;
      let sid: boolean | undefined;
      if (device.role === 'owner_listener') {
        const ownerUser = await store.getOwnerUser(device.tenant_id);
        if (ownerUser) {
          uid = ownerUser.id;
          email = ownerUser.email ?? undefined;
          const isSuper =
            ownerUser.is_superadmin ||
            config.adminOwnerPhones.includes(ownerUser.phone) ||
            (ownerUser.email ? config.adminEmails.includes(ownerUser.email.toLowerCase()) : false);
          if (isSuper) sid = true;
        }
      }

      const accessToken = signAccessToken(
        {
          sub: device.id,
          tid: device.tenant_id,
          bid: device.branch_id,
          rid: device.register_id,
          role: device.role,
          uid,
          email,
          sid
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

    const { session, is_superadmin, email, owner_phone } = webFound;
    const newRefreshToken = generateRefreshToken();
    await store.rotateWebSessionRefreshToken(session.id, sha256Hex(newRefreshToken));

    const effectiveSuper =
      is_superadmin ||
      (owner_phone ? config.adminOwnerPhones.includes(owner_phone) : false) ||
      (email ? config.adminEmails.includes(email.toLowerCase()) : false);

    const accessToken = signAccessToken(
      {
        sub: session.id,
        tid: session.tenant_id,
        bid: session.branch_id,
        rid: session.register_id,
        role: 'owner_web',
        uid: session.user_id,
        email: email ?? undefined,
        sid: effectiveSuper || undefined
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
