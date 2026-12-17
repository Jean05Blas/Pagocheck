import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type AppContext } from '../src/app.js';
import type { FcmSender } from '../src/services/fcmService.js';
import { hmacSha256Hex, sha256Hex } from '../src/utils/crypto.js';

function signPost(deviceId: string, deviceSecret: string, urlPath: string, body: unknown) {
  const ts = String(Date.now());
  const nonce = crypto.randomUUID();
  const rawBody = JSON.stringify(body);
  const canonical = `POST|${urlPath}|${ts}|${nonce}|${sha256Hex(rawBody)}`;
  return {
    rawBody,
    headers: {
      'content-type': 'application/json',
      'x-device-id': deviceId,
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-signature': hmacSha256Hex(deviceSecret, canonical)
    }
  };
}

describe('Web Portal Auth, Admin Unlock, Invite Code, Watchdog, Readiness & Static Web', () => {
  let ctx: AppContext | null = null;
  let tmpDir: string | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.app.close();
      ctx = null;
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it('enforces OWNER_INVITE_CODE, owner web-login, admin unlock, superadmin phone, and RBAC', async () => {
    ctx = await buildApp({
      config: {
        storageDriver: 'memory',
        adminApiKey: 'super-secret-admin-key',
        ownerInviteCode: 'PILOTO-2026',
        adminOwnerPhones: ['999000111'],
        heartbeatSweepMs: 60_000,
        subscriptionSweepMs: 0
      },
      logger: false
    });

    // 1. Reject registration without valid invite_code
    const badInvite = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/register',
      payload: {
        business_name: 'Tienda Uno',
        owner_phone: '999000222',
        pin: '1234',
        device_name: 'Moto G',
        android_id_hash: 'android-hash-001',
        invite_code: 'WRONG'
      }
    });
    expect(badInvite.statusCode).toBe(403);

    // 2. Register regular owner & superadmin owner with valid invite_code
    const regRegular = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Bodega Regular',
          owner_phone: '999000222',
          pin: '1234',
          device_name: 'Redmi 12',
          android_id_hash: 'hash-reg',
          invite_code: 'PILOTO-2026'
        }
      })
    ).json();
    expect(regRegular.is_superadmin).toBe(false);

    const regSuper = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Bodega Operador',
          owner_phone: '999000111',
          pin: '5678',
          device_name: 'Samsung S23',
          android_id_hash: 'hash-sup',
          invite_code: 'PILOTO-2026'
        }
      })
    ).json();
    expect(regSuper.is_superadmin).toBe(true);

    // 3. Rate-limit on web-login wrong PIN (5 failures -> 6th returns 429)
    for (let i = 0; i < 5; i++) {
      const failLogin = await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/web-login',
        payload: { owner_phone: '999000222', pin: '0000' }
      });
      expect(failLogin.statusCode).toBe(401);
    }
    const lockedLogin = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/web-login',
      payload: { owner_phone: '999000222', pin: '1234' }
    });
    expect(lockedLogin.statusCode).toBe(429);

    // 4. Successful web-login for superadmin owner & regular owner (using fresh phone)
    const superLoginRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/web-login',
      payload: { owner_phone: '999000111', pin: '5678' }
    });
    expect(superLoginRes.statusCode).toBe(200);
    const superWeb = superLoginRes.json();
    expect(superWeb.is_superadmin).toBe(true);
    expect(superWeb.settings).toBeTruthy();

    // Superadmin Bearer token accesses /v1/admin/overview directly
    const superAdminOv = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${superWeb.access_token}` }
    });
    expect(superAdminOv.statusCode).toBe(200);
    expect(superAdminOv.json().summary.total_tenants).toBe(2);

    // Regular owner web session via refresh rotation
    const refreshSuper = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: superWeb.refresh_token }
    });
    expect(refreshSuper.statusCode).toBe(200);
    expect(refreshSuper.json().access_token).toBeTruthy();

    // owner_web can read summary, get/patch settings, create pairing-code WITHOUT HMAC
    const summaryRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/summary',
      headers: { authorization: `Bearer ${superWeb.access_token}` }
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json().settings).toBeTruthy();

    const getSettingsRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/tenant/settings',
      headers: { authorization: `Bearer ${superWeb.access_token}` }
    });
    expect(getSettingsRes.statusCode).toBe(200);

    const patchSettingsRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/v1/tenant/settings',
      headers: { authorization: `Bearer ${superWeb.access_token}` },
      payload: { pin: '5678', show_security_code: true }
    });
    expect(patchSettingsRes.statusCode).toBe(200);
    expect(patchSettingsRes.json().settings.show_security_code).toBe(true);

    const webPairRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/pairing-codes',
      headers: { authorization: `Bearer ${superWeb.access_token}` },
      payload: { pin: '5678' }
    });
    expect(webPairRes.statusCode).toBe(201);
    expect(webPairRes.json().code).toHaveLength(6);

    // owner_web MUST NOT be allowed to call /v1/payments/ingest
    const webIngestAttempt = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${superWeb.access_token}` },
      payload: {}
    });
    expect(webIngestAttempt.statusCode).toBe(403);

    // 5. Regular owner cannot access /v1/admin/overview without unlock, then unlocks via /v1/auth/admin/unlock
    const blockedAdmin = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${regRegular.access_token}` }
    });
    expect(blockedAdmin.statusCode).toBe(401);

    // Wrong admin_key rate-limit (5 failures -> 6th returns 429 on separate device? Test 4 failures then 1 success, then new test or 5 failures)
    const badUnlock = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/admin/unlock',
      headers: { authorization: `Bearer ${regRegular.access_token}` },
      payload: { admin_key: 'wrong-key' }
    });
    expect(badUnlock.statusCode).toBe(403);

    const goodUnlock = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/admin/unlock',
      headers: { authorization: `Bearer ${regRegular.access_token}` },
      payload: { admin_key: 'super-secret-admin-key' }
    });
    expect(goodUnlock.statusCode).toBe(200);
    const { admin_authorized, admin_token } = goodUnlock.json();
    expect(admin_authorized).toBe(true);
    expect(admin_token).toBeTruthy();

    const unlockedAdminOv = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${admin_token}` }
    });
    expect(unlockedAdminOv.statusCode).toBe(200);

    // Verify 429 lockout on /v1/auth/admin/unlock after 5 failures
    for (let i = 0; i < 5; i++) {
      const r = await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/admin/unlock',
        headers: { authorization: `Bearer ${regRegular.access_token}` },
        payload: { admin_key: 'bad-key' }
      });
      expect(r.statusCode).toBe(403);
    }
    const lockedUnlock = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/admin/unlock',
      headers: { authorization: `Bearer ${regRegular.access_token}` },
      payload: { admin_key: 'super-secret-admin-key' }
    });
    expect(lockedUnlock.statusCode).toBe(429);
  });

  it('runs SubscriptionWatchdog with 48h grace and 03:00-04:59 America/Lima night suspension window', async () => {
    const fcmCalls: number[] = [];
    const mockFcm: FcmSender = {
      sendHighPriorityData: vi.fn(async (tokens) => {
        fcmCalls.push(tokens.length);
        return tokens.length;
      })
    };

    ctx = await buildApp({
      config: {
        storageDriver: 'memory',
        trialDays: 14,
        graceHours: 48,
        heartbeatSweepMs: 60_000,
        subscriptionSweepMs: 0
      },
      fcm: mockFcm,
      logger: false
    });

    const address = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const wsBase = address.replace('http://', 'ws://');

    const reg = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Polleria El Brasero',
          owner_phone: '944111222',
          pin: '2468',
          device_name: 'Redmi Note',
          android_id_hash: 'own-wd-1'
        }
      })
    ).json();

    const pairSigned = signPost(reg.device_id, reg.device_secret, '/v1/pairing-codes', {
      pin: '2468'
    });
    const { code } = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/pairing-codes',
        headers: { authorization: `Bearer ${reg.access_token}`, ...pairSigned.headers },
        payload: pairSigned.rawBody
      })
    ).json();

    const worker = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/worker/pair',
        payload: { code, device_name: 'Parlante', android_id_hash: 'wrk-wd-1' }
      })
    ).json();

    await ctx.app.inject({
      method: 'PUT',
      url: '/v1/devices/fcm-token',
      headers: { authorization: `Bearer ${worker.access_token}` },
      payload: { fcm_token: 'fcm-wd-worker-001' }
    });

    // Connect worker WS to observe subscription.status notifications
    const wsEvents: Array<{ type: string; data: Record<string, unknown> }> = [];
    const ws = new WebSocket(`${wsBase}/v1/realtime?token=${worker.access_token}`);
    ws.on('message', (raw) => wsEvents.push(JSON.parse(raw.toString('utf8'))));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });

    // First real payment starts 14-day trial
    const pBody = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('wd-k1'),
      text_hash: sha256Hex('wd-t1'),
      content_fingerprint: sha256Hex('yape|2000|juan|'),
      provider: 'yape',
      amount_cents: 2000,
      currency: 'PEN',
      sender_name: 'Juan',
      occurred_at_ms: Date.now()
    };
    const pSigned = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', pBody);
    await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...pSigned.headers },
      payload: pSigned.rawBody
    });

    const tenant = await ctx.store.getTenantById(reg.tenant_id);
    expect(tenant?.status).toBe('trial');
    const trialEndMs = Date.parse(tenant!.trial_ends_at!);

    // 1. After trial ends (+1h), watchdog moves trial -> past_due
    const tGrace = await ctx.watchdog.runOnce(trialEndMs + 3600_000);
    expect(tGrace).toHaveLength(1);
    expect(tGrace[0].new_status).toBe('past_due');

    // 2. After 48h grace, at 14:00 America/Lima (19:00 UTC) -> MUST NOT suspend during peak hours!
    const dayAfterGraceMs = trialEndMs + 49 * 3600_000;
    const lima14hDate = new Date(dayAfterGraceMs);
    lima14hDate.setUTCHours(19, 0, 0, 0); // 14:00 Lima
    const peakTimeMs = Math.max(lima14hDate.getTime(), trialEndMs + 49 * 3600_000);
    // Ensure UTC hour is 19 (14:00 Lima)
    const peakCheck = new Date(peakTimeMs);
    if (peakCheck.getUTCHours() !== 19) peakCheck.setUTCHours(19, 0, 0, 0);
    const tPeak = await ctx.watchdog.runOnce(peakCheck.getTime());
    expect(tPeak).toHaveLength(0);
    expect((await ctx.store.getTenantById(reg.tenant_id))?.status).toBe('past_due');

    // 3. After 48h grace, at 03:15 America/Lima (08:15 UTC) -> suspends!
    const nightDate = new Date(trialEndMs + 72 * 3600_000);
    nightDate.setUTCHours(8, 15, 0, 0); // 03:15 Lima
    const tNight = await ctx.watchdog.runOnce(nightDate.getTime());
    expect(tNight).toHaveLength(1);
    expect(tNight[0].new_status).toBe('suspended');
    expect((await ctx.store.getTenantById(reg.tenant_id))?.status).toBe('suspended');

    await new Promise((r) => setTimeout(r, 50));
    expect(
      wsEvents.some((e) => e.type === 'subscription.status' && e.data.status === 'suspended')
    ).toBe(true);
    expect(fcmCalls.length).toBeGreaterThanOrEqual(2); // payment + suspension notice

    ws.close();
  });

  it('exposes /health/ready (200 and 503) and serves SPA static bundle when SERVE_WEB=true', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yapevoz-web-'));
    await fs.writeFile(path.join(tmpDir, 'index.html'), '<html><body>YapeVoz Portal</body></html>');
    await fs.mkdir(path.join(tmpDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'assets', 'app.js'), 'console.log("ok");');

    ctx = await buildApp({
      config: {
        storageDriver: 'memory',
        serveWeb: true,
        webDistDir: tmpDir,
        heartbeatSweepMs: 60_000,
        subscriptionSweepMs: 0
      },
      logger: false
    });

    const readyRes = await ctx.app.inject({ method: 'GET', url: '/health/ready' });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json().status).toBe('ready');

    // Simulate failed dependency readiness -> 503
    const origReady = ctx.store.checkReady.bind(ctx.store);
    ctx.store.checkReady = async () => ({
      ok: false,
      storage: 'postgres',
      postgres: 'error',
      redis: 'ok',
      error: 'connection refused'
    });
    const notReadyRes = await ctx.app.inject({ method: 'GET', url: '/health/ready' });
    expect(notReadyRes.statusCode).toBe(503);
    ctx.store.checkReady = origReady;

    // Static web serving & SPA fallback
    const rootRes = await ctx.app.inject({ method: 'GET', url: '/' });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.body).toContain('YapeVoz Portal');

    const assetRes = await ctx.app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(assetRes.statusCode).toBe(200);
    expect(assetRes.headers['content-type']).toContain('application/javascript');

    const spaRouteRes = await ctx.app.inject({ method: 'GET', url: '/owner/dashboard' });
    expect(spaRouteRes.statusCode).toBe(200);
    expect(spaRouteRes.body).toContain('YapeVoz Portal');

    // Missing API route still returns 404 JSON, never index.html
    const missingApiRes = await ctx.app.inject({ method: 'GET', url: '/v1/nonexistent' });
    expect(missingApiRes.statusCode).toBe(404);
  });
});
