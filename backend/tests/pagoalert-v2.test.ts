import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp, sanitizeUrlForLogs, type AppContext } from '../src/app.js';
import type { FcmDataPayload, FcmSender } from '../src/services/fcmService.js';
import type { FirebaseTokenVerifier, VerifiedFirebaseUser } from '../src/services/firebaseAuthService.js';
import { hmacSha256Hex, sha256Hex } from '../src/utils/crypto.js';
import { isValidPeruPhone, normalizePeruPhone } from '../src/utils/phone.js';

function signRequest(
  method: string,
  deviceId: string,
  deviceSecret: string,
  urlPath: string,
  body?: unknown
) {
  const ts = String(Date.now());
  const nonce = crypto.randomUUID();
  const rawBody = body === undefined ? '' : JSON.stringify(body);
  const canonical = `${method.toUpperCase()}|${urlPath}|${ts}|${nonce}|${sha256Hex(rawBody)}`;
  return {
    rawBody,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      'x-device-id': deviceId,
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-signature': hmacSha256Hex(deviceSecret, canonical)
    }
  };
}

describe('PagoAlert v2: Phone Norm, Public Config, Firebase Auth, Mute vs Pause vs Revoke', () => {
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

  it('normalizes Peruvian phones and redacts WS ?token= from log URLs', () => {
    expect(normalizePeruPhone('987654321')).toBe('987654321');
    expect(normalizePeruPhone('+51 987 654 321')).toBe('987654321');
    expect(normalizePeruPhone('51987-654-321')).toBe('987654321');
    expect(isValidPeruPhone('+51 912 345 678')).toBe(true);
    expect(isValidPeruPhone('12345')).toBe(false);

    const redacted = sanitizeUrlForLogs('/v1/realtime?token=eyJhbGciOiJIUzI1NiJ9.abc.xyz&foo=1');
    expect(redacted).toBe('/v1/realtime?token=[REDACTED]&foo=1');
  });

  it('handles Firebase login/register (open signup, no 409 on re-login) and ADMIN_EMAILS RBAC', async () => {
    const tokenUsers = new Map<string, VerifiedFirebaseUser>([
      [
        'tok-new-owner-001',
        {
          uid: 'fb-uid-owner-1',
          email: 'dueno@bodega.pe',
          email_verified: true,
          name: 'Pedro Bodeguero',
          sign_in_provider: 'google.com'
        }
      ],
      [
        'tok-admin-001',
        {
          uid: 'fb-uid-admin-1',
          email: 'operador@pagoalert.pe',
          email_verified: true,
          name: 'Operador PagoAlert',
          sign_in_provider: 'password'
        }
      ],
      [
        'tok-unverified-admin',
        {
          uid: 'fb-uid-spoof-1',
          email: 'operador@pagoalert.pe',
          email_verified: false,
          name: 'Spoofed Unverified',
          sign_in_provider: 'password'
        }
      ],
      [
        'tok-unverified-owner',
        {
          uid: 'fb-uid-spoof-2',
          email: 'dueno@bodega.pe',
          email_verified: false,
          name: 'Unverified Owner',
          sign_in_provider: 'password'
        }
      ]
    ]);

    const mockVerifier: FirebaseTokenVerifier = {
      verifyIdToken: async (idToken: string) => {
        const user = tokenUsers.get(idToken);
        if (!user) throw new Error('Invalid token');
        return user;
      }
    };

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pagoalert-spa-'));
    await fs.writeFile(path.join(tmpDir, 'index.html'), '<html><title>PagoAlert</title></html>');

    ctx = await buildApp({
      config: {
        storageDriver: 'memory',
        ownerInviteCode: undefined,
        adminEmails: ['operador@pagoalert.pe'],
        serveWeb: true,
        webDistDir: tmpDir,
        heartbeatSweepMs: 60_000,
        subscriptionSweepMs: 0
      },
      firebaseVerifier: mockVerifier,
      logger: false
    });

    // 1. /v1/public-config & /admin SPA route
    const pubRes = await ctx.app.inject({ method: 'GET', url: '/v1/public-config' });
    expect(pubRes.statusCode).toBe(200);
    expect(pubRes.json().brand).toBe('PagoAlert');
    expect(pubRes.json().invite_code_required).toBe(false);
    expect(pubRes.json().firebase?.projectId).toBe('pagocheckv1');

    const adminSpaRes = await ctx.app.inject({ method: 'GET', url: '/admin' });
    expect(adminSpaRes.statusCode).toBe(200);
    expect(adminSpaRes.body).toContain('PagoAlert');

    // 2. First firebase-login for unregistered user -> needs_onboarding: true
    const preLoginRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/firebase-login',
      payload: { id_token: 'tok-new-owner-001', client_type: 'android' }
    });
    expect(preLoginRes.statusCode).toBe(200);
    expect(preLoginRes.json()).toEqual({
      needs_onboarding: true,
      email: 'dueno@bodega.pe',
      display_name: 'Pedro Bodeguero',
      provider: 'google.com'
    });

    // 3. Open registration WITHOUT invite_code succeeds (normalizes +51 phone)
    const fbRegRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/firebase-register',
      payload: {
        id_token: 'tok-new-owner-001',
        business_name: 'Minimarket San Pedro',
        owner_phone: '+51 987 654 321',
        pin: '1357',
        client_type: 'android',
        device_name: 'Redmi Note 13',
        android_id_hash: 'android-fb-001'
      }
    });
    expect(fbRegRes.statusCode).toBe(201);
    const firstSession = fbRegRes.json();
    expect(firstSession.device_secret).toHaveLength(64);
    expect(firstSession.is_superadmin).toBe(false);

    // 4. Logout & re-login on same Android phone -> NO 409, fresh device_secret returned
    const reloginSameRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/firebase-login',
      payload: {
        id_token: 'tok-new-owner-001',
        client_type: 'android',
        device_name: 'Redmi Note 13',
        android_id_hash: 'android-fb-001'
      }
    });
    expect(reloginSameRes.statusCode).toBe(200);
    const secondSession = reloginSameRes.json();
    expect(secondSession.needs_onboarding).toBe(false);
    expect(secondSession.device_id).toBe(firstSession.device_id);
    expect(secondSession.device_secret).toHaveLength(64);

    // 5. Login on a DIFFERENT Android phone -> cleanly replaces & revokes old listener (NO 409)
    const reloginNewPhoneRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/firebase-login',
      payload: {
        id_token: 'tok-new-owner-001',
        client_type: 'android',
        device_name: 'Samsung A55',
        android_id_hash: 'android-fb-002',
        replace_listener: true
      }
    });
    expect(reloginNewPhoneRes.statusCode).toBe(200);
    const thirdSession = reloginNewPhoneRes.json();
    expect(thirdSession.device_id).not.toBe(firstSession.device_id);
    expect(await ctx.store.isDeviceRevoked(firstSession.device_id)).toBe(true);

    // 6. Normal owner cannot use /v1/admin/overview (401) or /v1/auth/admin/firebase-login (403)
    const normalAdminAttempt = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${thirdSession.access_token}` }
    });
    expect(normalAdminAttempt.statusCode).toBe(401);

    const normalAdminFbAttempt = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/admin/firebase-login',
      payload: { id_token: 'tok-new-owner-001' }
    });
    expect(normalAdminFbAttempt.statusCode).toBe(403);

    // 7. ADMIN_EMAILS user authenticates via /v1/auth/admin/firebase-login & accesses /v1/admin/overview
    const adminFbRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/admin/firebase-login',
      payload: { id_token: 'tok-admin-001' }
    });
    expect(adminFbRes.statusCode).toBe(200);
    const { admin_token } = adminFbRes.json();
    expect(admin_token).toBeTruthy();

    const adminOvRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${admin_token}` }
    });
    expect(adminOvRes.statusCode).toBe(200);
    expect(adminOvRes.json().summary.total_tenants).toBe(1);

    // 8. ADMIN_EMAILS owner registers + refreshes both Android & Web tokens -> preserves sid/email!
    const adminOwnerReg = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/firebase-register',
        payload: {
          id_token: 'tok-admin-001',
          business_name: 'Tienda Operador',
          owner_phone: '+51 944 888 777',
          pin: '7777',
          client_type: 'android',
          device_name: 'Pixel Operador',
          android_id_hash: 'android-adm-001'
        }
      })
    ).json();
    expect(adminOwnerReg.is_superadmin).toBe(true);

    const refreshedAdminDevice = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refresh_token: adminOwnerReg.refresh_token }
      })
    ).json();
    const adminAfterDeviceRefresh = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${refreshedAdminDevice.access_token}` }
    });
    expect(adminAfterDeviceRefresh.statusCode).toBe(200);

    const adminWebLogin = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/firebase-login',
        payload: { id_token: 'tok-admin-001', client_type: 'web' }
      })
    ).json();
    const refreshedAdminWeb = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refresh_token: adminWebLogin.refresh_token }
      })
    ).json();
    const adminAfterWebRefresh = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { authorization: `Bearer ${refreshedAdminWeb.access_token}` }
    });
    expect(adminAfterWebRefresh.statusCode).toBe(200);

    // 9. POST /v1/admin/tenants normalizes +51 phone and logs actor email
    const adminCreateTenant = await ctx.app.inject({
      method: 'POST',
      url: '/v1/admin/tenants',
      headers: { authorization: `Bearer ${admin_token}` },
      payload: {
        business_name: 'Bodega Creada Admin',
        owner_phone: '+51 933 222 111',
        pin: '4545'
      }
    });
    expect(adminCreateTenant.statusCode).toBe(201);
    expect(adminCreateTenant.json().owner_phone).toBe('933222111');

    const createdWebLogin = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/web-login',
      payload: { owner_phone: '933222111', pin: '4545' }
    });
    expect(createdWebLogin.statusCode).toBe(200);

    const auditRes = await ctx.app.inject({
      method: 'GET',
      url: `/v1/admin/audit-logs?tenant_id=${adminCreateTenant.json().id}&action=admin.tenant_created`,
      headers: { authorization: `Bearer ${admin_token}` }
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().items[0].actor_id).toBe('operador@pagoalert.pe');

    // 10. Unverified email CANNOT auto-link existing owner or unlock ADMIN_EMAILS
    const unverifiedOwnerLogin = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/owner/firebase-login',
      payload: { id_token: 'tok-unverified-owner', client_type: 'web' }
    });
    expect(unverifiedOwnerLogin.statusCode).toBe(200);
    expect(unverifiedOwnerLogin.json().needs_onboarding).toBe(true);

    const unverifiedAdminLogin = await ctx.app.inject({
      method: 'POST',
      url: '/v1/auth/admin/firebase-login',
      payload: { id_token: 'tok-unverified-admin' }
    });
    expect(unverifiedAdminLogin.statusCode).toBe(403);
  });

  it('enforces Mute (WS muted:true, no FCM) vs Pause (no WS, no FCM) vs Revoke and exposes heartbeat on GET /v1/devices', async () => {
    const fcmDeliveries: Array<{ tokens: string[]; data: FcmDataPayload }> = [];
    const mockFcm: FcmSender = {
      sendHighPriorityData: vi.fn(async (tokens, data) => {
        fcmDeliveries.push({ tokens: [...tokens], data });
        return tokens.length;
      })
    };

    ctx = await buildApp({
      config: { storageDriver: 'memory', heartbeatSweepMs: 60_000, subscriptionSweepMs: 0 },
      fcm: mockFcm,
      logger: false
    });

    const address = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const wsBase = address.replace('http://', 'ws://');

    const owner = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Café Central',
          owner_phone: '+51 955 111 222',
          pin: '2580',
          device_name: 'Xiaomi Owner',
          android_id_hash: 'own-ctrl-1'
        }
      })
    ).json();

    const webOwner = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/web-login',
        payload: { owner_phone: '955111222', pin: '2580' }
      })
    ).json();

    // Pair Worker A & Worker B
    const pairWorker = async (name: string, androidId: string, fcmToken: string) => {
      const codeRes = await ctx!.app.inject({
        method: 'POST',
        url: '/v1/pairing-codes',
        headers: { authorization: `Bearer ${webOwner.access_token}` },
        payload: { pin: '2580' }
      });
      const { code } = codeRes.json();
      const wRes = await ctx!.app.inject({
        method: 'POST',
        url: '/v1/auth/worker/pair',
        payload: { code, device_name: name, android_id_hash: androidId }
      });
      expect(wRes.statusCode).toBe(201);
      const w = wRes.json();
      await ctx!.app.inject({
        method: 'PUT',
        url: '/v1/devices/fcm-token',
        headers: { authorization: `Bearer ${w.access_token}` },
        payload: { fcm_token: fcmToken }
      });
      return w;
    };

    const workerA = await pairWorker('Moto Caja A', 'worker-android-a1', 'fcm-token-worker-A');
    const workerB = await pairWorker('Moto Caja B', 'worker-android-b1', 'fcm-token-worker-B');

    // Send heartbeat for Worker A with battery/volume/BT flags
    await ctx.app.inject({
      method: 'POST',
      url: '/v1/devices/heartbeat',
      headers: { authorization: `Bearer ${workerA.access_token}` },
      payload: {
        battery_pct: 42,
        network_type: 'wifi',
        nls_connected: false,
        volume_zero: true,
        bt_connected: false
      }
    });

    // Connect WebSockets for Worker A, Worker B, and Owner Web
    const eventsA: Array<{ type: string; data: Record<string, unknown> }> = [];
    const eventsB: Array<{ type: string; data: Record<string, unknown> }> = [];
    const eventsWeb: Array<{ type: string; data: Record<string, unknown> }> = [];
    let closeCodeA: number | null = null;

    const connectWs = (
      token: string,
      sink: Array<{ type: string; data: Record<string, unknown> }>,
      onClose?: (code: number) => void
    ) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/v1/realtime?token=${token}`);
        ws.on('message', (raw) => sink.push(JSON.parse(raw.toString('utf8'))));
        if (onClose) ws.on('close', (code) => onClose(code));
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });

    const wsA = await connectWs(workerA.access_token, eventsA, (c) => (closeCodeA = c));
    const wsB = await connectWs(workerB.access_token, eventsB);
    const wsWeb = await connectWs(webOwner.access_token, eventsWeb);

    // 0. Cannot pause/mute an owner_listener device (400)
    const badPauseOwner = await ctx.app.inject({
      method: 'PATCH',
      url: `/v1/devices/${owner.device_id}`,
      headers: {
        authorization: `Bearer ${webOwner.access_token}`,
        'x-owner-pin': '2580'
      },
      payload: { is_paused: true }
    });
    expect(badPauseOwner.statusCode).toBe(400);

    // 1. Owner MUTES Worker A + sets alias
    const muteRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/v1/devices/${workerA.device_id}`,
      headers: {
        authorization: `Bearer ${webOwner.access_token}`,
        'x-owner-pin': '2580'
      },
      payload: { alias: 'Caja Barra', is_muted: true, is_paused: false }
    });
    expect(muteRes.statusCode).toBe(200);
    expect(muteRes.json().device.alias).toBe('Caja Barra');
    expect(muteRes.json().device.is_muted).toBe(true);

    // GET /v1/devices reflects alias, is_muted, and heartbeat snapshot
    const devsRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/devices',
      headers: { authorization: `Bearer ${webOwner.access_token}` }
    });
    expect(devsRes.statusCode).toBe(200);
    const devA = devsRes.json().devices.find((d: { id: string }) => d.id === workerA.device_id);
    expect(devA.alias).toBe('Caja Barra');
    expect(devA.is_muted).toBe(true);
    expect(devA.heartbeat.status).toBe('online');
    expect(devA.heartbeat.battery_pct).toBe(42);
    expect(devA.heartbeat.volume_zero).toBe(true);

    // Ingest Payment #1: Worker A gets WS muted:true + NO FCM; Worker B gets WS muted:false + FCM
    const p1 = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('ctrl-k1'),
      text_hash: sha256Hex('ctrl-t1'),
      content_fingerprint: sha256Hex('yape|1800|Luis|'),
      provider: 'yape',
      amount_cents: 1800,
      currency: 'PEN',
      sender_name: 'Luis',
      occurred_at_ms: Date.now()
    };
    const s1 = signRequest('POST', owner.device_id, owner.device_secret, '/v1/payments/ingest', p1);
    const r1 = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${owner.access_token}`, ...s1.headers },
      payload: s1.rawBody
    });
    expect(r1.statusCode).toBe(201);

    await new Promise((r) => setTimeout(r, 80));
    expect(eventsA.some((e) => e.type === 'device.settings' && e.data.is_muted === true)).toBe(true);
    const p1EvtA = eventsA.find((e) => e.type === 'payment.new' && e.data.amount_cents === 1800);
    const p1EvtB = eventsB.find((e) => e.type === 'payment.new' && e.data.amount_cents === 1800);
    const p1EvtWeb = eventsWeb.find((e) => e.type === 'payment.new' && e.data.amount_cents === 1800);
    expect(p1EvtA?.data.muted).toBe(true);
    expect(p1EvtB?.data.muted).toBe(false);
    expect(p1EvtWeb).toBeTruthy();
    expect(fcmDeliveries[0].tokens).toEqual(['fcm-token-worker-B']);

    // 2. Owner PAUSES Worker A
    const pauseRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/v1/devices/${workerA.device_id}`,
      headers: {
        authorization: `Bearer ${webOwner.access_token}`,
        'x-owner-pin': '2580'
      },
      payload: { is_muted: false, is_paused: true }
    });
    expect(pauseRes.statusCode).toBe(200);

    // Ingest Payment #2: Worker A receives NEITHER WS NOR FCM; Worker B + Web still receive
    const p2 = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('ctrl-k2'),
      text_hash: sha256Hex('ctrl-t2'),
      content_fingerprint: sha256Hex('yape|2900|Rosa|'),
      provider: 'yape',
      amount_cents: 2900,
      currency: 'PEN',
      sender_name: 'Rosa',
      occurred_at_ms: Date.now()
    };
    const s2 = signRequest('POST', owner.device_id, owner.device_secret, '/v1/payments/ingest', p2);
    const r2 = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${owner.access_token}`, ...s2.headers },
      payload: s2.rawBody
    });
    expect(r2.statusCode).toBe(201);

    await new Promise((r) => setTimeout(r, 80));
    expect(eventsA.some((e) => e.type === 'payment.new' && e.data.amount_cents === 2900)).toBe(false);
    expect(eventsB.some((e) => e.type === 'payment.new' && e.data.amount_cents === 2900)).toBe(true);
    expect(eventsWeb.some((e) => e.type === 'payment.new' && e.data.amount_cents === 2900)).toBe(true);
    expect(fcmDeliveries[1].tokens).toEqual(['fcm-token-worker-B']);

    // Worker A /today while paused returns device_state.is_paused = true and empty items
    const todayPausedRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/today',
      headers: { authorization: `Bearer ${workerA.access_token}` }
    });
    expect(todayPausedRes.statusCode).toBe(200);
    expect(todayPausedRes.json().device_state.is_paused).toBe(true);
    expect(todayPausedRes.json().items).toEqual([]);

    // 3. Owner REVOKES Worker A -> WS device.revoked + close 4001 + API 401
    const revRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/v1/devices/${workerA.device_id}`,
      headers: {
        authorization: `Bearer ${webOwner.access_token}`,
        'x-owner-pin': '2580'
      }
    });
    expect(revRes.statusCode).toBe(200);

    await new Promise((r) => setTimeout(r, 80));
    expect(eventsA.some((e) => e.type === 'device.revoked')).toBe(true);
    expect(closeCodeA).toBe(4001);

    const afterRevokeRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/today',
      headers: { authorization: `Bearer ${workerA.access_token}` }
    });
    expect(afterRevokeRes.statusCode).toBe(401);

    wsA.close();
    wsB.close();
    wsWeb.close();
  });
});
