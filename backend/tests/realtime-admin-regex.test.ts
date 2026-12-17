import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type AppContext } from '../src/app.js';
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

describe('Realtime WebSocket, Heartbeat Watchdog & Admin Panel APIs', () => {
  let ctx: AppContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.app.close();
      ctx = null;
    }
  });

  it('streams payment.new and owner.status over WebSocket, and suspends relay via Admin API', async () => {
    ctx = await buildApp({
      config: { storageDriver: 'memory', adminApiKey: 'test-admin-secret', heartbeatSweepMs: 60_000 },
      logger: false
    });

    const address = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const wsBase = address.replace('http://', 'ws://');

    const reg = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Chifa Express',
          owner_phone: '977555444',
          pin: '9090',
          device_name: 'Xiaomi Redmi',
          android_id_hash: 'own-ws-1'
        }
      })
    ).json();

    const pairSigned = signPost(reg.device_id, reg.device_secret, '/v1/pairing-codes', {
      pin: '9090'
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
        payload: { code, device_name: 'Tablet Caja', android_id_hash: 'wrk-ws-1' }
      })
    ).json();

    // Connect worker WebSocket (attach message listener before open completes)
    const received: Array<{ type: string; data: Record<string, unknown> }> = [];
    const ws = new WebSocket(`${wsBase}/v1/realtime?token=${worker.access_token}`);
    ws.on('message', (raw) => {
      received.push(JSON.parse(raw.toString('utf8')));
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });

    // Wait for initial owner.status frame
    await new Promise((r) => setTimeout(r, 50));
    expect(received.some((m) => m.type === 'owner.status')).toBe(true);

    // Owner sends heartbeat with nls_connected = false -> worker receives listener_down
    const hbDownRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/devices/heartbeat',
      headers: { authorization: `Bearer ${reg.access_token}` },
      payload: { battery_pct: 60, network_type: 'wifi', nls_connected: false }
    });
    expect(hbDownRes.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(
      received.some((m) => m.type === 'owner.status' && m.data.status === 'listener_down')
    ).toBe(true);

    // Owner ingests payment -> worker receives payment.new over WS
    const pBody = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('ws-key-1'),
      text_hash: sha256Hex('Pedro te envio S/ 35.00'),
      content_fingerprint: sha256Hex('yape|3500|pedro|'),
      provider: 'yape',
      amount_cents: 3500,
      currency: 'PEN',
      sender_name: 'Pedro Gomez',
      occurred_at_ms: Date.now()
    };
    const pSigned = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', pBody);
    const pRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...pSigned.headers },
      payload: pSigned.rawBody
    });
    expect(pRes.statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    expect(received.some((m) => m.type === 'payment.new' && m.data.amount_cents === 3500)).toBe(
      true
    );

    // Admin overview reflects tenant, online status, and last_payment
    // Plus create a second tenant with no heartbeat yet -> counted as unknown inside offline_count
    const createTenantRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/admin/tenants',
      headers: { 'x-admin-key': 'test-admin-secret' },
      payload: {
        business_name: 'Minimarket Nuevo',
        owner_phone: '955444333',
        pin: '5555'
      }
    });
    expect(createTenantRes.statusCode).toBe(201);

    const ovRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { 'x-admin-key': 'test-admin-secret' }
    });
    expect(ovRes.statusCode).toBe(200);
    const ov = ovRes.json();
    expect(ov.summary.total_tenants).toBe(2);
    expect(ov.summary.online_count).toBe(1);
    expect(ov.summary.unknown_count).toBe(1);
    expect(ov.summary.offline_count).toBe(1);
    const chifa = ov.tenants.find((t: { business_name: string }) => t.business_name === 'Chifa Express');
    expect(chifa.last_payment.amount_cents).toBe(3500);

    // Admin suspends subscription -> next payment is saved as suppressed_expired & NOT relayed
    const suspRes = await ctx.app.inject({
      method: 'POST',
      url: `/v1/admin/tenants/${reg.tenant_id}/subscription`,
      headers: { 'x-admin-key': 'test-admin-secret' },
      payload: { action: 'suspend', notes: 'Trial vencido sin pago' }
    });
    expect(suspRes.statusCode).toBe(200);

    const p2Body = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('ws-key-2'),
      text_hash: sha256Hex('Ana te envio S/ 20.00'),
      content_fingerprint: sha256Hex('yape|2000|ana|'),
      provider: 'yape',
      amount_cents: 2000,
      currency: 'PEN',
      sender_name: 'Ana Diaz',
      occurred_at_ms: Date.now()
    };
    const p2Signed = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', p2Body);
    const p2Res = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...p2Signed.headers },
      payload: p2Signed.rawBody
    });
    expect(p2Res.statusCode).toBe(201);
    expect(p2Res.json().status).toBe('suppressed_expired');
    expect(p2Res.json().relayed).toBe(false);

    // Admin Regex RE2JS validation & live test
    const badRegexRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/admin/regex-rules',
      headers: { 'x-admin-key': 'test-admin-secret' },
      payload: {
        provider: 'yape',
        package_name: 'com.bcp.innovacxion.yapeapp',
        pattern: '(?=lookahead_not_allowed_in_re2)foo',
        priority: 10
      }
    });
    expect(badRegexRes.statusCode).toBe(400);

    const testRegexRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/admin/regex-rules/test',
      headers: { 'x-admin-key': 'test-admin-secret' },
      payload: {
        pattern:
          '(?i)^(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*(?P<amount>[0-9]+(?:\\.[0-9]{1,2})?).*?c[oó]d\\.?\\s*seguridad\\s*[:\\s]+(?P<security_code>[0-9]{3})',
        text: 'Luis Quispe te envió un pago por S/ 45.50. Cód. seguridad: 739'
      }
    });
    expect(testRegexRes.statusCode).toBe(200);
    expect(testRegexRes.json().matched).toBe(true);
    expect(testRegexRes.json().amount_cents).toBe(4550);
    expect(testRegexRes.json().sender_name).toBe('Luis Quispe');
    expect(testRegexRes.json().security_code).toBe('739');

    // Mixed groups_map with numeric indices (as used by admin-web / fallback JSON)
    const createIndexedRuleRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/admin/regex-rules',
      headers: { 'x-admin-key': 'test-admin-secret' },
      payload: {
        provider: 'plin_bcp',
        package_name: 'com.bcp.bank.bcp',
        pattern: '(?i)(.+?)\\s+te\\s+envi[oó]\\s+S/\\s*([0-9]+(?:\\.[0-9]{1,2})?)',
        groups_map: { sender: 1, amount: 2 },
        priority: 25
      }
    });
    expect(createIndexedRuleRes.statusCode).toBe(201);
    expect(createIndexedRuleRes.json().groups_map).toEqual({ sender: 1, amount: 2 });

    const testIndexedRes = await ctx.app.inject({
      method: 'POST',
      url: '/v1/admin/regex-rules/test',
      headers: { 'x-admin-key': 'test-admin-secret' },
      payload: {
        pattern: '(?i)(.+?)\\s+te\\s+envi[oó]\\s+S/\\s*([0-9]+(?:\\.[0-9]{1,2})?)',
        groups_map: { sender: 1, amount: 2 },
        text: 'Rosa Perez te envió S/ 28.50'
      }
    });
    expect(testIndexedRes.statusCode).toBe(200);
    expect(testIndexedRes.json().matched).toBe(true);
    expect(testIndexedRes.json().sender_name).toBe('Rosa Perez');
    expect(testIndexedRes.json().amount_cents).toBe(2850);

    // Audit logs recorded events
    const logsRes = await ctx.app.inject({
      method: 'GET',
      url: `/v1/admin/audit-logs?tenant_id=${reg.tenant_id}`,
      headers: { 'x-admin-key': 'test-admin-secret' }
    });
    expect(logsRes.statusCode).toBe(200);
    expect(logsRes.json().total).toBeGreaterThanOrEqual(3);

    ws.close();
  });
});
