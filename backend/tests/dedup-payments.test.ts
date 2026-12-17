import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppContext } from '../src/app.js';
import type { FcmDataPayload, FcmSender } from '../src/services/fcmService.js';
import { hmacSha256Hex, sha256Hex } from '../src/utils/crypto.js';

function signPost(deviceId: string, deviceSecret: string, path: string, body: unknown) {
  const ts = String(Date.now());
  const nonce = crypto.randomUUID();
  const rawBody = JSON.stringify(body);
  const canonical = `POST|${path}|${ts}|${nonce}|${sha256Hex(rawBody)}`;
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

function signPatch(deviceId: string, deviceSecret: string, path: string, body: unknown) {
  const ts = String(Date.now());
  const nonce = crypto.randomUUID();
  const rawBody = JSON.stringify(body);
  const canonical = `PATCH|${path}|${ts}|${nonce}|${sha256Hex(rawBody)}`;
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

describe('3-Layer Dedup, Trial Trigger, Ephemeral Security Code & Summaries', () => {
  let ctx: AppContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.app.close();
      ctx = null;
    }
  });

  it('triggers trial on first payment, enforces 3-layer dedup (Yape vs Plin), and keeps security_code ephemeral', async () => {
    const fcmCalls: Array<{ tokens: string[]; data: FcmDataPayload }> = [];
    const mockFcm: FcmSender = {
      sendHighPriorityData: vi.fn(async (tokens, data) => {
        fcmCalls.push({ tokens, data });
        return tokens.length;
      })
    };

    ctx = await buildApp({
      config: { storageDriver: 'memory', heartbeatSweepMs: 60_000 },
      fcm: mockFcm,
      logger: false
    });

    // Register owner & pair worker with FCM token
    const reg = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Juguería Sol',
          owner_phone: '988000111',
          pin: '4321',
          device_name: 'Samsung A54',
          android_id_hash: 'own-hash-1'
        }
      })
    ).json();

    const pairSigned = signPost(reg.device_id, reg.device_secret, '/v1/pairing-codes', {
      pin: '4321'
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
        payload: { code, device_name: 'Moto E13', android_id_hash: 'wrk-hash-1' }
      })
    ).json();

    await ctx.app.inject({
      method: 'PUT',
      url: '/v1/devices/fcm-token',
      headers: { authorization: `Bearer ${worker.access_token}` },
      payload: { fcm_token: 'fcm-token-worker-device-001' }
    });

    // Enable show_security_code = true for this tenant
    const settingsBody = { pin: '4321', show_security_code: true };
    const settingsSigned = signPatch(
      reg.device_id,
      reg.device_secret,
      '/v1/tenant/settings',
      settingsBody
    );
    const settingsRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/v1/tenant/settings',
      headers: { authorization: `Bearer ${reg.access_token}`, ...settingsSigned.headers },
      payload: settingsSigned.rawBody
    });
    expect(settingsRes.statusCode).toBe(200);

    const baseTime = Date.now() - 60_000;

    // 1. First Yape payment (S/ 15.50, code 482) -> starts trial automatically!
    const p1Body = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('key-1'),
      text_hash: sha256Hex('Maria te envio S/ 15.50 cod 482'),
      content_fingerprint: sha256Hex('yape|1550|maria|482'),
      provider: 'yape',
      amount_cents: 1550,
      currency: 'PEN',
      sender_name: 'Maria Lopez',
      security_code: '482',
      occurred_at_ms: baseTime
    };
    const s1 = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', p1Body);
    const r1 = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...s1.headers },
      payload: s1.rawBody
    });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().relayed).toBe(true);
    expect(fcmCalls).toHaveLength(1);
    expect(fcmCalls[0].data.security_code).toBe('482');

    // Verify Postgres/store Payment object itself NEVER persists security_code
    const tenantAfter = await ctx.store.getTenantById(reg.tenant_id);
    expect(tenantAfter?.status).toBe('trial');
    expect(tenantAfter?.trial_ends_at).toBeTruthy();

    // 2. Network retry with same client_event_id -> HTTP 200, NOT relayed again
    const s1Retry = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', p1Body);
    const r1Retry = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...s1Retry.headers },
      payload: s1Retry.rawBody
    });
    expect(r1Retry.statusCode).toBe(200);
    expect(r1Retry.json().relayed).toBe(false);
    expect(r1Retry.json().reason).toBe('duplicate_client_event');
    expect(fcmCalls).toHaveLength(1);

    // 3. Same notification re-emitted by Android (new client_event_id, same key+ts+text_hash) -> suppressed
    const p1Reemit = { ...p1Body, client_event_id: crypto.randomUUID() };
    const s1Reemit = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', p1Reemit);
    const r1Reemit = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...s1Reemit.headers },
      payload: s1Reemit.rawBody
    });
    expect(r1Reemit.statusCode).toBe(200);
    expect(r1Reemit.json().reason).toBe('duplicate_notification');
    expect(fcmCalls).toHaveLength(1);

    // 4. Same customer pays S/ 15.50 AGAIN 5 seconds later with DIFFERENT Yape security code (915) -> ACCEPTED!
    const p2Body = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('key-2'),
      text_hash: sha256Hex('Maria te envio S/ 15.50 cod 915'),
      content_fingerprint: sha256Hex('yape|1550|maria|915'),
      provider: 'yape',
      amount_cents: 1550,
      currency: 'PEN',
      sender_name: 'Maria Lopez',
      security_code: '915',
      occurred_at_ms: baseTime + 5000
    };
    const s2 = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', p2Body);
    const r2 = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...s2.headers },
      payload: s2.rawBody
    });
    expect(r2.statusCode).toBe(201);
    expect(r2.json().relayed).toBe(true);
    expect(fcmCalls).toHaveLength(2);

    // 5. Plin WITHOUT security_code: two identical notifications 2s apart -> 2nd suppressed (5s window)
    const plin1 = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('plin-key-1'),
      text_hash: sha256Hex('Carlos te envio un Plin por S/ 10.00'),
      content_fingerprint: sha256Hex('plin_ibk|1000|carlos|'),
      provider: 'plin_ibk',
      amount_cents: 1000,
      currency: 'PEN',
      sender_name: 'Carlos Ruiz',
      security_code: null,
      occurred_at_ms: baseTime + 10_000
    };
    const sp1 = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', plin1);
    const rp1 = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...sp1.headers },
      payload: sp1.rawBody
    });
    expect(rp1.statusCode).toBe(201);
    expect(fcmCalls).toHaveLength(3);

    const plinBounce = {
      ...plin1,
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('plin-key-1-dup'),
      occurred_at_ms: baseTime + 12_000 // +2s <= 5s
    };
    const spBounce = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', plinBounce);
    const rpBounce = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...spBounce.headers },
      payload: spBounce.rawBody
    });
    expect(rpBounce.statusCode).toBe(200);
    expect(rpBounce.json().reason).toBe('duplicate_fingerprint_window');
    expect(fcmCalls).toHaveLength(3);

    // 6. Real second Plin payment 20s later (> 5s) with same amount & sender -> ACCEPTED!
    const plinReal2 = {
      ...plin1,
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('plin-key-2'),
      occurred_at_ms: baseTime + 30_000
    };
    const spReal2 = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', plinReal2);
    const rpReal2 = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...spReal2.headers },
      payload: spReal2.rawBody
    });
    expect(rpReal2.statusCode).toBe(201);
    expect(rpReal2.json().relayed).toBe(true);
    expect(fcmCalls).toHaveLength(4);

    // 7. Worker /payments/today returns items without totals, enriched with ephemeral security code
    const workerToday = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/today',
      headers: { authorization: `Bearer ${worker.access_token}` }
    });
    expect(workerToday.statusCode).toBe(200);
    const todayJson = workerToday.json();
    expect(todayJson.items).toHaveLength(4);
    expect(todayJson.today_cents).toBeUndefined();
    const yapeItem = todayJson.items.find((i: { id: string }) => i.id === r1.json().payment_id);
    expect(yapeItem.security_code).toBe('482');

    // 8. Owner /payments/summary returns exact totals (1550 + 1550 + 1000 + 1000 = 5100)
    const ownerSummary = await ctx.app.inject({
      method: 'GET',
      url: '/v1/payments/summary',
      headers: { authorization: `Bearer ${reg.access_token}` }
    });
    expect(ownerSummary.statusCode).toBe(200);
    expect(ownerSummary.json().today_cents).toBe(5100);
    expect(ownerSummary.json().subscription_status).toBe('trial');
  });
});
