import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import type { BackendStore } from '../store/store.js';
import type { DeviceRole, JwtClaims, TokenRole } from '../types.js';
import {
  decryptSecret,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualHex,
  timingSafeEqualStr,
  verifyAccessToken,
  verifyPin
} from '../utils/crypto.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: JwtClaims;
    rawBody?: Buffer;
  }
}

export function createAuthHooks(config: AppConfig, store: BackendStore) {
  async function verifyClaimsAndRevocation(token: string): Promise<JwtClaims | null> {
    let claims: JwtClaims;
    try {
      claims = verifyAccessToken(token, config.jwtSecret);
    } catch {
      return null;
    }

    if (claims.role === 'admin_web') {
      return claims.adm === true ? claims : null;
    }

    const revoked =
      claims.role === 'owner_web'
        ? await store.isWebSessionRevoked(claims.sub)
        : await store.isDeviceRevoked(claims.sub);
    if (revoked) return null;

    return claims;
  }

  async function authenticateJwt(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Missing Bearer token' });
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const claims = await verifyClaimsAndRevocation(token);
    if (!claims) {
      return reply.code(401).send({ error: 'Invalid, expired, or revoked token' });
    }
    request.auth = claims;
  }

  function requireRole(role: DeviceRole) {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      if (!request.auth) {
        return reply.code(401).send({ error: 'Unauthenticated' });
      }
      if (request.auth.role !== role) {
        return reply.code(403).send({ error: `Forbidden: requires role ${role}` });
      }
    };
  }

  function requireAnyRole(roles: TokenRole[]) {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      if (!request.auth) {
        return reply.code(401).send({ error: 'Unauthenticated' });
      }
      if (!roles.includes(request.auth.role)) {
        return reply.code(403).send({ error: `Forbidden: requires role ${roles.join(' or ')}` });
      }
    };
  }

  async function verifyHmacSignature(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.auth) {
      return reply.code(401).send({ error: 'Unauthenticated' });
    }
    const headerDeviceId = request.headers['x-device-id'];
    const headerTs = request.headers['x-timestamp'];
    const headerNonce = request.headers['x-nonce'];
    const headerSig = request.headers['x-signature'];

    if (
      typeof headerDeviceId !== 'string' ||
      typeof headerTs !== 'string' ||
      typeof headerNonce !== 'string' ||
      typeof headerSig !== 'string'
    ) {
      return reply.code(401).send({ error: 'Missing HMAC security headers' });
    }

    if (headerDeviceId !== request.auth.sub) {
      return reply.code(403).send({ error: 'X-Device-Id mismatch' });
    }

    const tsMs = Number(headerTs);
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 90_000) {
      return reply.code(401).send({ error: 'X-Timestamp outside ±90s window' });
    }

    if (headerNonce.length < 8 || headerNonce.length > 128) {
      return reply.code(401).send({ error: 'Invalid X-Nonce' });
    }

    const freshNonce = await store.consumeNonce(headerDeviceId, headerNonce, 180);
    if (!freshNonce) {
      return reply.code(401).send({ error: 'Replay detected: nonce already used' });
    }

    const device = await store.getDeviceById(headerDeviceId);
    if (!device || device.is_revoked || !device.device_secret_enc) {
      return reply.code(401).send({ error: 'Device secret unavailable or revoked' });
    }

    const deviceSecret = decryptSecret(device.device_secret_enc, config.masterEncryptionKey);
    const method = request.method.toUpperCase();
    const pathOnly = request.url.split('?')[0];
    const rawBodyBuf = request.rawBody ?? Buffer.alloc(0);
    const bodyHash = sha256Hex(rawBodyBuf);
    const canonical = `${method}|${pathOnly}|${headerTs}|${headerNonce}|${bodyHash}`;
    const expectedSig = hmacSha256Hex(deviceSecret, canonical);

    if (!timingSafeEqualHex(expectedSig, headerSig.toLowerCase())) {
      return reply.code(401).send({ error: 'Invalid HMAC signature' });
    }
  }

  async function verifyHmacIfListener(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    if (!request.auth) {
      return reply.code(401).send({ error: 'Unauthenticated' });
    }
    if (request.auth.role === 'owner_listener') {
      return verifyHmacSignature(request, reply);
    }
    if (request.auth.role !== 'owner_web') {
      return reply.code(403).send({ error: 'Forbidden' });
    }
  }

  async function verifyOwnerPin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.auth) {
      return reply.code(401).send({ error: 'Unauthenticated' });
    }
    const rlKey = `pin:${request.auth.tid}`;
    const currentAttempts = await store.getRateLimitCount(rlKey);
    if (currentAttempts >= 5) {
      reply.header('Retry-After', '300');
      return reply.code(429).send({
        error: 'Demasiados intentos fallidos de PIN. Espera 5 minutos.'
      });
    }

    const headerPin = request.headers['x-owner-pin'];
    const bodyPin =
      request.body && typeof request.body === 'object' && 'pin' in request.body
        ? (request.body as { pin?: unknown }).pin
        : undefined;
    const pin = typeof headerPin === 'string' ? headerPin : typeof bodyPin === 'string' ? bodyPin : null;

    if (!pin || !/^\d{4}$/.test(pin)) {
      await store.incrementRateLimit(rlKey, 300);
      return reply.code(403).send({ error: 'Valid 4-digit owner PIN required' });
    }

    const owner = await store.getOwnerUser(request.auth.tid);
    if (!owner || !verifyPin(pin, owner.pin_hash)) {
      await store.incrementRateLimit(rlKey, 300);
      return reply.code(403).send({ error: 'Invalid owner PIN' });
    }

    await store.clearRateLimit(rlKey);
  }

  async function authenticateAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const key = request.headers['x-admin-key'];
    if (typeof key === 'string' && timingSafeEqualStr(key, config.adminApiKey)) {
      return;
    }

    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      const claims = await verifyClaimsAndRevocation(token);
      const emailInAdmins =
        Boolean(claims?.email) && config.adminEmails.includes(claims!.email!.toLowerCase());
      if (claims && (claims.adm === true || claims.sid === true || emailInAdmins)) {
        request.auth = claims;
        return;
      }
    }

    return reply.code(401).send({ error: 'Invalid X-Admin-Key or unauthorized admin token' });
  }

  return {
    authenticateJwt,
    requireRole,
    requireAnyRole,
    verifyHmacSignature,
    verifyHmacIfListener,
    verifyOwnerPin,
    authenticateAdmin
  };
}
