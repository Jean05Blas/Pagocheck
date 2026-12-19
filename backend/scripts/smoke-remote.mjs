#!/usr/bin/env node
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadWebSocketCtor() {
  const wsPath = path.resolve(__dirname, '../node_modules/ws/wrapper.mjs');
  try {
    const mod = await import(pathToFileURL(wsPath).href);
    return mod.default ?? mod.WebSocket;
  } catch {
    try {
      const mod = await import('ws');
      return mod.default ?? mod.WebSocket;
    } catch {
      if (typeof globalThis.WebSocket === 'function') {
        return globalThis.WebSocket;
      }
      throw new Error('No WebSocket implementation found');
    }
  }
}

function parseCliArgs(argv) {
  const args = {
    baseUrl: process.env.BASE_URL || '',
    adminKey: process.env.ADMIN_API_KEY || '',
    inviteCode: process.env.OWNER_INVITE_CODE || ''
  };

  for (const token of argv.slice(2)) {
    if (token.startsWith('--url=')) args.baseUrl = token.slice(6);
    else if (token.startsWith('--admin-key=')) args.adminKey = token.slice(12);
    else if (token.startsWith('--invite-code=')) args.inviteCode = token.slice(14);
    else if (!token.startsWith('--') && !args.baseUrl) args.baseUrl = token;
  }

  if (!args.baseUrl) {
    console.error(
      'Uso: node backend/scripts/smoke-remote.mjs <BASE_URL> [--admin-key=KEY] [--invite-code=CODE]'
    );
    process.exit(1);
  }

  args.baseUrl = args.baseUrl.replace(/\/+$/, '');
  return args;
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hmacSign(secret, method, reqPath, timestampMs, nonce, rawBody) {
  const bodyHash = sha256Hex(rawBody);
  const canonical = `${method.toUpperCase()}|${reqPath}|${timestampMs}|${nonce}|${bodyHash}`;
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

async function apiFetch(baseUrl, reqPath, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
  const headers = { ...(opts.headers || {}) };

  if (opts.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (opts.token) {
    headers['Authorization'] = `Bearer ${opts.token}`;
  }
  if (opts.hmac) {
    const ts = opts.hmac.timestampMs ?? String(Date.now());
    const nonce = opts.hmac.nonce ?? crypto.randomUUID();
    const cleanPath = reqPath.split('?')[0];
    headers['X-Device-Id'] = opts.hmac.deviceId;
    headers['X-Timestamp'] = ts;
    headers['X-Nonce'] = nonce;
    headers['X-Signature'] = hmacSign(
      opts.hmac.deviceSecret,
      method,
      cleanPath,
      ts,
      nonce,
      rawBody
    );
  }

  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: opts.body !== undefined ? rawBody : undefined
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data, raw: text, headers: res.headers };
}

function toWsUrl(baseUrl, token) {
  const wsBase = baseUrl.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/v1/realtime?token=${encodeURIComponent(token)}`;
}

async function main() {
  const cfg = parseCliArgs(process.argv);
  const WebSocketCtor = await loadWebSocketCtor();
  const results = [];
  const step = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      const ms = Date.now() - t0;
      results.push({ name, ok: true, ms, detail });
      console.log(`[PASS] ${name} (${ms}ms)${detail ? ` - ${detail}` : ''}`);
    } catch (err) {
      const ms = Date.now() - t0;
      results.push({ name, ok: false, ms, error: err.message });
      console.error(`[FAIL] ${name} (${ms}ms): ${err.message}`);
      throw err;
    }
  };

  console.log(`==> Smoke Remote QA against: ${cfg.baseUrl}`);

  await step('GET /health/ready (PagoAlert Postgres + Redis)', async () => {
    const res = await apiFetch(cfg.baseUrl, '/health/ready');
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.raw}`);
    assert.equal(res.data?.brand, 'PagoAlert');
    return JSON.stringify(res.data);
  });

  await step('GET /v1/public-config', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/public-config');
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.raw}`);
    assert.equal(res.data?.brand, 'PagoAlert');
    assert.equal(typeof res.data?.invite_code_required, 'boolean');
    return `invite_required=${res.data.invite_code_required}`;
  });

  const suffix = crypto.randomBytes(4).toString('hex');
  const ownerPhone = `+519${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const ownerPin = '4829';

  if (cfg.inviteCode) {
    await step('Invite code gate rejects invalid invite_code (403)', async () => {
      const res = await apiFetch(cfg.baseUrl, '/v1/auth/owner/register', {
        method: 'POST',
        body: {
          business_name: `Smoke Gate ${suffix}`,
          owner_phone: ownerPhone,
          pin: ownerPin,
          device_name: 'SmokeTester',
          android_id_hash: sha256Hex(`gate-${suffix}`),
          invite_code: 'WRONG-INVITE-CODE'
        }
      });
      assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${res.raw}`);
    });
  }

  let ownerSession;
  await step('POST /v1/auth/owner/register', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/auth/owner/register', {
      method: 'POST',
      body: {
        business_name: `Bodega Smoke ${suffix}`,
        owner_phone: ownerPhone,
        pin: ownerPin,
        device_name: 'SmokeOwnerPhone',
        android_id_hash: sha256Hex(`owner-${suffix}`),
        ...(cfg.inviteCode ? { invite_code: cfg.inviteCode } : {})
      }
    });
    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.raw}`);
    assert.ok(res.data?.access_token && res.data?.device_secret, 'Missing owner credentials');
    ownerSession = res.data;
    return `tenant=${ownerSession.tenant_id}`;
  });

  let ownerWebSession;
  await step('POST /v1/auth/owner/web-login', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/auth/owner/web-login', {
      method: 'POST',
      body: { owner_phone: ownerPhone, pin: ownerPin }
    });
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.raw}`);
    assert.ok(res.data?.access_token, 'Missing owner web access_token');
    ownerWebSession = res.data;
    return `is_superadmin=${Boolean(ownerWebSession.is_superadmin)}`;
  });

  if (cfg.adminKey) {
    await step('POST /v1/auth/admin/unlock + GET /v1/admin/overview', async () => {
      const unlockRes = await apiFetch(cfg.baseUrl, '/v1/auth/admin/unlock', {
        method: 'POST',
        token: ownerWebSession.access_token,
        body: { admin_key: cfg.adminKey }
      });
      assert.equal(unlockRes.status, 200, `Expected 200, got ${unlockRes.status}: ${unlockRes.raw}`);
      assert.equal(unlockRes.data?.admin_authorized, true);
      assert.ok(unlockRes.data?.admin_token, 'Missing admin_token');

      const ovRes = await apiFetch(cfg.baseUrl, '/v1/admin/overview', {
        token: unlockRes.data.admin_token
      });
      assert.equal(ovRes.status, 200, `Expected 200 overview, got ${ovRes.status}: ${ovRes.raw}`);
      assert.ok(Array.isArray(ovRes.data?.tenants), 'tenants must be an array');
      return `tenants=${ovRes.data.tenants.length}`;
    });
  }

  await step('PATCH /v1/tenant/settings (enable show_security_code)', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/tenant/settings', {
      method: 'PATCH',
      token: ownerWebSession.access_token,
      body: { pin: ownerPin, show_security_code: true }
    });
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.raw}`);
  });

  let pairingCode;
  await step('POST /v1/pairing-codes (HMAC)', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/pairing-codes', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret },
      body: { pin: ownerPin }
    });
    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.raw}`);
    assert.ok(res.data?.code?.length === 6, 'Expected 6-char pairing code');
    pairingCode = res.data.code;
    return `code=${pairingCode}`;
  });

  let workerSession;
  await step('POST /v1/auth/worker/pair', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/auth/worker/pair', {
      method: 'POST',
      body: {
        code: pairingCode,
        device_name: 'SmokeWorkerCaja',
        android_id_hash: sha256Hex(`worker-${suffix}`)
      }
    });
    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.raw}`);
    assert.ok(res.data?.access_token, 'Missing worker access_token');
    workerSession = res.data;
    return `worker_device=${workerSession.device_id}`;
  });

  const wsEvents = [];
  let wsCloseCode = null;
  const ws = new WebSocketCtor(toWsUrl(cfg.baseUrl, workerSession.access_token));

  await step('Connect Worker WebSocket /v1/realtime', async () => {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket connect timeout')), 8000);
      ws.on('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.on('message', (raw) => {
        try {
          wsEvents.push(JSON.parse(raw.toString()));
        } catch {
          // ignore
        }
      });
      ws.on('close', (code) => {
        wsCloseCode = code;
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  });

  const waitForWsEvent = async (predicate, timeoutMs = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = wsEvents.find(predicate);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for WS event; received: ${JSON.stringify(wsEvents)}`);
  };

  const yapeEventId = crypto.randomUUID();
  const yapeOccurredMs = Date.now();
  const yapeBody = {
    client_event_id: yapeEventId,
    notification_key_hash: sha256Hex(`yape-key-${suffix}`),
    text_hash: sha256Hex(`yape-text-${suffix}`),
    content_fingerprint: sha256Hex(`yape|2550|Juan Smoke|482`),
    provider: 'yape',
    amount_cents: 2550,
    currency: 'PEN',
    sender_name: 'Juan Smoke',
    security_code: '482',
    occurred_at_ms: yapeOccurredMs,
    is_grouped_summary: false
  };

  await step('Ingest Yape + WS realtime delivery (security_code visual)', async () => {
    const res = await apiFetch(cfg.baseUrl, '/v1/payments/ingest', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret },
      body: yapeBody
    });
    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.raw}`);
    assert.equal(res.data?.relayed, true);

    const wsMsg = await waitForWsEvent(
      (m) => m.type === 'payment.new' && m.data?.id === res.data.payment_id
    );
    assert.equal(wsMsg.data.amount_cents, 2550);
    assert.equal(wsMsg.data.security_code, '482');
    return `payment_id=${res.data.payment_id}`;
  });

  await step('Ingest Plin + WS realtime delivery', async () => {
    const plinBody = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex(`plin-key-${suffix}`),
      text_hash: sha256Hex(`plin-text-${suffix}`),
      content_fingerprint: sha256Hex(`plin_ibk|1400|Maria Smoke|`),
      provider: 'plin_ibk',
      amount_cents: 1400,
      currency: 'PEN',
      sender_name: 'Maria Smoke',
      security_code: null,
      occurred_at_ms: Date.now(),
      is_grouped_summary: false
    };
    const res = await apiFetch(cfg.baseUrl, '/v1/payments/ingest', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret },
      body: plinBody
    });
    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.raw}`);
    assert.equal(res.data?.relayed, true);
    await waitForWsEvent((m) => m.type === 'payment.new' && m.data?.id === res.data.payment_id);
  });

  await step('Idempotency dedup + HMAC anti-replay nonce check', async () => {
    const beforeCount = wsEvents.filter((m) => m.type === 'payment.new').length;
    const dupRes = await apiFetch(cfg.baseUrl, '/v1/payments/ingest', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret },
      body: yapeBody
    });
    assert.equal(dupRes.status, 200, `Expected 200 dedup, got ${dupRes.status}: ${dupRes.raw}`);
    assert.equal(dupRes.data?.relayed, false);

    // Replay same nonce must fail with 401
    const fixedNonce = crypto.randomUUID();
    const fixedTs = String(Date.now());
    const first = await apiFetch(cfg.baseUrl, '/v1/pairing-codes', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: {
        deviceId: ownerSession.device_id,
        deviceSecret: ownerSession.device_secret,
        nonce: fixedNonce,
        timestampMs: fixedTs
      },
      body: { pin: ownerPin }
    });
    assert.equal(first.status, 201);

    const replay = await apiFetch(cfg.baseUrl, '/v1/pairing-codes', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: {
        deviceId: ownerSession.device_id,
        deviceSecret: ownerSession.device_secret,
        nonce: fixedNonce,
        timestampMs: fixedTs
      },
      body: { pin: ownerPin }
    });
    assert.equal(replay.status, 401, `Expected 401 replay rejection, got ${replay.status}`);

    const afterCount = wsEvents.filter((m) => m.type === 'payment.new').length;
    assert.equal(afterCount, beforeCount, 'Duplicate payment must not re-emit WS');
  });

  await step('RBAC worker /today (no totals) vs /summary (403)', async () => {
    const todayRes = await apiFetch(cfg.baseUrl, '/v1/payments/today?since_ts=0', {
      token: workerSession.access_token
    });
    assert.equal(todayRes.status, 200);
    assert.equal(todayRes.data.today_cents, undefined, 'Worker must never see totals');
    assert.ok(todayRes.data.items.length >= 2);
    assert.ok(todayRes.data.device_state, 'Missing device_state');

    const forbiddenRes = await apiFetch(cfg.baseUrl, '/v1/payments/summary', {
      token: workerSession.access_token
    });
    assert.equal(forbiddenRes.status, 403);
  });

  await step('Worker controls: Mute (WS muted:true) vs Pause (no WS) vs Unpause', async () => {
    const muteRes = await apiFetch(cfg.baseUrl, `/v1/devices/${workerSession.device_id}`, {
      method: 'PATCH',
      token: ownerWebSession.access_token,
      headers: { 'X-Owner-Pin': ownerPin },
      body: { alias: 'Caja Principal', is_muted: true, is_paused: false }
    });
    assert.equal(muteRes.status, 200, `Expected 200 mute, got ${muteRes.status}: ${muteRes.raw}`);
    await waitForWsEvent((m) => m.type === 'device.settings' && m.data?.is_muted === true);

    const mutedPayRes = await apiFetch(cfg.baseUrl, '/v1/payments/ingest', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret },
      body: {
        client_event_id: crypto.randomUUID(),
        notification_key_hash: sha256Hex(`muted-k-${suffix}`),
        text_hash: sha256Hex(`muted-t-${suffix}`),
        content_fingerprint: sha256Hex(`yape|1100|Muted Smoke|`),
        provider: 'yape',
        amount_cents: 1100,
        currency: 'PEN',
        sender_name: 'Muted Smoke',
        occurred_at_ms: Date.now()
      }
    });
    assert.equal(mutedPayRes.status, 201);
    const mutedWs = await waitForWsEvent(
      (m) => m.type === 'payment.new' && m.data?.id === mutedPayRes.data.payment_id
    );
    assert.equal(mutedWs.data.muted, true);

    // Pause worker -> no payment.new arrives
    const pauseRes = await apiFetch(cfg.baseUrl, `/v1/devices/${workerSession.device_id}`, {
      method: 'PATCH',
      token: ownerWebSession.access_token,
      headers: { 'X-Owner-Pin': ownerPin },
      body: { is_muted: false, is_paused: true }
    });
    assert.equal(pauseRes.status, 200);
    await waitForWsEvent((m) => m.type === 'device.settings' && m.data?.is_paused === true);

    const beforePausedCount = wsEvents.filter((m) => m.type === 'payment.new').length;
    const pausedPayRes = await apiFetch(cfg.baseUrl, '/v1/payments/ingest', {
      method: 'POST',
      token: ownerSession.access_token,
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret },
      body: {
        client_event_id: crypto.randomUUID(),
        notification_key_hash: sha256Hex(`paused-k-${suffix}`),
        text_hash: sha256Hex(`paused-t-${suffix}`),
        content_fingerprint: sha256Hex(`yape|1200|Paused Smoke|`),
        provider: 'yape',
        amount_cents: 1200,
        currency: 'PEN',
        sender_name: 'Paused Smoke',
        occurred_at_ms: Date.now()
      }
    });
    assert.equal(pausedPayRes.status, 201);
    await new Promise((r) => setTimeout(r, 300));
    const afterPausedCount = wsEvents.filter((m) => m.type === 'payment.new').length;
    assert.equal(afterPausedCount, beforePausedCount, 'Paused worker must not receive payment.new');
  });

  await step('Revoke worker device (DELETE /v1/devices/:id -> WS revoked)', async () => {
    const revRes = await apiFetch(cfg.baseUrl, `/v1/devices/${workerSession.device_id}`, {
      method: 'DELETE',
      token: ownerSession.access_token,
      headers: { 'X-Owner-Pin': ownerPin },
      hmac: { deviceId: ownerSession.device_id, deviceSecret: ownerSession.device_secret }
    });
    assert.equal(revRes.status, 200, `Expected 200 revoke, got ${revRes.status}: ${revRes.raw}`);

    const start = Date.now();
    while (
      wsCloseCode === null &&
      !wsEvents.some((m) => m.type === 'device.revoked') &&
      Date.now() - start < 5000
    ) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const gotRevokeEvent = wsEvents.some((m) => m.type === 'device.revoked');
    assert.ok(
      gotRevokeEvent || wsCloseCode === 4001,
      `Expected device.revoked or WS close 4001, got close=${wsCloseCode}, events=${JSON.stringify(wsEvents)}`
    );

    const afterRevoke = await apiFetch(cfg.baseUrl, '/v1/payments/today', {
      token: workerSession.access_token
    });
    assert.equal(afterRevoke.status, 401);
  });

  try {
    ws.close();
  } catch {
    // ignore
  }

  console.log(`\nALL ${results.length} SMOKE CHECKS PASSED.`);
}

main().catch((err) => {
  console.error('\nSMOKE REMOTE FAILED:', err?.stack || err);
  process.exit(1);
});
