import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app.js';
import { hmacSha256Hex, sha256Hex } from '../src/utils/crypto.js';

function signHeaders(params: {
  deviceId: string;
  deviceSecret: string;
  method: string;
  path: string;
  body?: unknown;
  timestampMs?: number;
  nonce?: string;
}) {
  const ts = String(params.timestampMs ?? Date.now());
  const nonce = params.nonce ?? crypto.randomUUID();
  const rawBody = params.body === undefined ? '' : JSON.stringify(params.body);
  const bodyHash = sha256Hex(rawBody);
  const canonical = `${params.method.toUpperCase()}|${params.path}|${ts}|${nonce}|${bodyHash}`;
  const signature = hmacSha256Hex(params.deviceSecret, canonical);
  return {
    rawBody,
    headers: {
      'x-device-id': params.deviceId,
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-signature': signature
    }
  };
}

describe('Auth, Pairing, HMAC Anti-Replay & RBAC', () => {
  let ctx: AppContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.app.close();
      ctx = null;
    }
  });

  it('registers owner, rotates refresh token, pairs worker once, enforces HMAC anti-replay & RBAC', async () => {
    ctx = await buildApp({
      config: { storageDriver: 'memory', heartbeatSweepMs: 60_000 },
      logger: false
    });

    // 1. Register owner
    const regRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/register',
      payload: {
        business_name: 'Bodega Don Pepe',
        owner_phone: '999111222',
        pin: '1234',
        device_name: 'Redmi Note 12',
        android_id_hash: 'android-owner-001'
      }
    });
    expect(regRes.statusCode).toBe(201);
    const owner = regRes.json();
    expect(owner.tenant_id).toBeTruthy();
    expect(owner.device_secret).toHaveLength(64);

    // Duplicate phone fails with 409
    const dupReg = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/register',
      payload: {
        business_name: 'Otra Bodega',
        owner_phone: '999111222',
        pin: '5678',
        device_name: 'Moto G',
        android_id_hash: 'android-owner-002'
      }
    });
    expect(dupReg.statusCode).toBe(409);

    // 2. Refresh token rotation
    const refreshRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: owner.refresh_token }
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotated = refreshRes.json();
    expect(rotated.access_token).toBeTruthy();
    expect(rotated.refresh_token).not.toBe(owner.refresh_token);

    // Old refresh token is rejected
    const oldRefreshRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: owner.refresh_token }
    });
    expect(oldRefreshRes.statusCode).toBe(401);

    // 3. Create pairing code (requires HMAC + valid PIN)
    const pairBody = { pin: '1234' };
    const signedPair = signHeaders({
      deviceId: owner.device_id,
      deviceSecret: owner.device_secret,
      method: 'POST',
      path: '/v1/pairing-codes',
      body: pairBody
    });
    const codeRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/pairing-codes',
      headers: {
        authorization: `Bearer ${rotated.access_token}`,
        'content-type': 'application/json',
        ...signedPair.headers
      },
      payload: signedPair.rawBody
    });
    expect(codeRes.statusCode).toBe(201);
    const { code } = codeRes.json();
    expect(code).toHaveLength(6);

    // Replay same nonce is blocked (401)
    const replayRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/pairing-codes',
      headers: {
        authorization: `Bearer ${rotated.access_token}`,
        'content-type': 'application/json',
        ...signedPair.headers
      },
      payload: signedPair.rawBody
    });
    expect(replayRes.statusCode).toBe(401);

    // Stale timestamp (>90s) is blocked (401)
    const staleSigned = signHeaders({
      deviceId: owner.device_id,
      deviceSecret: owner.device_secret,
      method: 'POST',
      path: '/v1/pairing-codes',
      body: pairBody,
      timestampMs: Date.now() - 120_000
    });
    const staleRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/pairing-codes',
      headers: {
        authorization: `Bearer ${rotated.access_token}`,
        'content-type': 'application/json',
        ...staleSigned.headers
      },
      payload: staleSigned.rawBody
    });
    expect(staleRes.statusCode).toBe(401);

    // 4. Worker pairs with code (single-use)
    const workerPairRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/worker/pair',
      payload: {
        code,
        device_name: 'Parlante Caja 1',
        android_id_hash: 'android-worker-001'
      }
    });
    expect(workerPairRes.statusCode).toBe(201);
    const worker = workerPairRes.json();
    expect(worker.business_name).toBe('Bodega Don Pepe');

    // Second attempt with same code fails with 409
    const reuseCodeRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/worker/pair',
      payload: {
        code,
        device_name: 'Intruso',
        android_id_hash: 'android-worker-002'
      }
    });
    expect(reuseCodeRes.statusCode).toBe(409);

    // 5. RBAC enforcement: worker cannot access owner summary or ingest
    const workerSummaryRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/summary',
      headers: { authorization: `Bearer ${worker.access_token}` }
    });
    expect(workerSummaryRes.statusCode).toBe(403);

    // Owner cannot access worker-only /today endpoint
    const ownerTodayRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/today',
      headers: { authorization: `Bearer ${rotated.access_token}` }
    });
    expect(ownerTodayRes.statusCode).toBe(403);

    // 6. Owner revokes worker device -> worker token is rejected immediately
    const delPath = `/v1/devices/${worker.device_id}`;
    const signedDel = signHeaders({
      deviceId: owner.device_id,
      deviceSecret: owner.device_secret,
      method: 'DELETE',
      path: delPath
    });
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: delPath,
      headers: {
        authorization: `Bearer ${rotated.access_token}`,
        'x-owner-pin': '1234',
        ...signedDel.headers
      }
    });
    expect(delRes.statusCode).toBe(200);

    const revokedWorkerCall = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/today',
      headers: { authorization: `Bearer ${worker.access_token}` }
    });
    expect(revokedWorkerCall.statusCode).toBe(401);

    // 7. Rate-limit on failed PIN attempts (5 failures -> 6th returns 429)
    for (let i = 0; i < 5; i++) {
      const badPinBody = { pin: '0000' };
      const badSigned = signHeaders({
        deviceId: owner.device_id,
        deviceSecret: owner.device_secret,
        method: 'POST',
        path: '/v1/pairing-codes',
        body: badPinBody
      });
      const r = await ctx.app.inject({
        method: 'POST',
        url: '/v1/pairing-codes',
        headers: {
          authorization: `Bearer ${rotated.access_token}`,
          'content-type': 'application/json',
          ...badSigned.headers
        },
        payload: badSigned.rawBody
      });
      expect(r.statusCode).toBe(403);
    }
    const lockedPinBody = { pin: '1234' };
    const lockedSigned = signHeaders({
      deviceId: owner.device_id,
      deviceSecret: owner.device_secret,
      method: 'POST',
      path: '/v1/pairing-codes',
      body: lockedPinBody
    });
    const lockedRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/pairing-codes',
      headers: {
        authorization: `Bearer ${rotated.access_token}`,
        'content-type': 'application/json',
        ...lockedSigned.headers
      },
      payload: lockedSigned.rawBody
    });
    expect(lockedRes.statusCode).toBe(429);

    // 8. Rate-limit on failed worker pairing attempts (5 failures -> 6th returns 429)
    for (let i = 0; i < 5; i++) {
      const badPair = await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/worker/pair',
        remoteAddress: '10.0.0.55',
        payload: {
          code: 'ZZZZ99',
          device_name: 'BruteForce',
          android_id_hash: 'bf-hash-1'
        }
      });
      expect(badPair.statusCode).toBe(404);
    }
    const lockedPair = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/worker/pair',
      remoteAddress: '10.0.0.55',
      payload: {
        code: 'ZZZZ99',
        device_name: 'BruteForce',
        android_id_hash: 'bf-hash-1'
      }
    });
    expect(lockedPair.statusCode).toBe(429);
  });
});
