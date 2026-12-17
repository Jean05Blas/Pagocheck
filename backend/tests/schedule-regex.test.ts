import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app.js';
import { hmacSha256Hex, sha256Hex } from '../src/utils/crypto.js';
import { testNotificationAgainstPattern } from '../src/utils/regexEngine.js';
import {
  checkRelaySchedule,
  computeHeartbeatStatus,
  getLimaStartOfDayMs
} from '../src/utils/time.js';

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

describe('Schedule, Heartbeat Thresholds, Grouped Summaries & Peru Regex Seed', () => {
  let ctx: AppContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.app.close();
      ctx = null;
    }
  });

  it('computes Lima midnight, schedule windows, and anti-Doze heartbeat thresholds', () => {
    // 2026-12-15T06:00:00Z is 2026-12-15T01:00:00 in Lima (UTC-5)
    const lima1am = Date.parse('2026-12-15T06:00:00.000Z');
    const limaStart = getLimaStartOfDayMs(lima1am);
    expect(new Date(limaStart).toISOString()).toBe('2026-12-15T05:00:00.000Z');

    // Quick pause suppresses relay
    const paused = checkRelaySchedule(
      {
        active_hours: { enabled: false, days: [1, 2, 3, 4, 5, 6, 7], start_hhmm: '07:00', end_hhmm: '22:00' },
        show_security_code: false,
        quick_pause_until: new Date(lima1am + 60 * 60 * 1000).toISOString()
      },
      lima1am
    );
    expect(paused).toEqual({ allowed: false, reason: 'quick_pause' });

    // Heartbeat thresholds: 0-90s online, 90-180s verifying, >180s offline
    const now = Date.now();
    expect(
      computeHeartbeatStatus(
        {
          device_id: 'd',
          tenant_id: 't',
          register_id: 'r',
          role: 'owner_listener',
          battery_pct: 80,
          network_type: 'wifi',
          nls_connected: true,
          last_seen_at: new Date(now - 30_000).toISOString(),
          last_seen_ms: now - 30_000
        },
        now
      )
    ).toBe('online');

    expect(
      computeHeartbeatStatus(
        {
          device_id: 'd',
          tenant_id: 't',
          register_id: 'r',
          role: 'owner_listener',
          battery_pct: 80,
          network_type: '4g',
          nls_connected: true,
          last_seen_at: new Date(now - 120_000).toISOString(),
          last_seen_ms: now - 120_000
        },
        now
      )
    ).toBe('verifying');

    expect(
      computeHeartbeatStatus(
        {
          device_id: 'd',
          tenant_id: 't',
          register_id: 'r',
          role: 'owner_listener',
          battery_pct: 80,
          network_type: '4g',
          nls_connected: true,
          last_seen_at: new Date(now - 200_000).toISOString(),
          last_seen_ms: now - 200_000
        },
        now
      )
    ).toBe('offline');
  });

  it('validates all seeded Peru Yape/Plin regex rules and quick-pause suppression', async () => {
    ctx = await buildApp({
      config: { storageDriver: 'memory', heartbeatSweepMs: 60_000 },
      logger: false
    });

    const reg = (
      await ctx.app.inject({
        method: 'POST',
        url: '/v1/auth/owner/register',
        payload: {
          business_name: 'Ferretería Central',
          owner_phone: '966333222',
          pin: '1122',
          device_name: 'Honor X7',
          android_id_hash: 'own-honor-1'
        }
      })
    ).json();

    // Fetch regex bundle
    const bundleRes = await ctx.app.inject({
      method: 'GET',
      url: '/v1/regex-rules?since_version=0',
      headers: { authorization: `Bearer ${reg.access_token}` }
    });
    expect(bundleRes.statusCode).toBe(200);
    const bundle = bundleRes.json();
    expect(bundle.allowed_packages.length).toBeGreaterThanOrEqual(6);

    const samples = [
      {
        provider: 'yape',
        text: 'Carlos Mendoza te envió un pago por S/ 1,250.50. El cód. de seguridad es: 814',
        expectedCents: 125050,
        expectedSec: '814'
      },
      {
        provider: 'plin_bcp',
        text: 'Rosa Flores te envió un Plin por S/ 25.00',
        expectedCents: 2500,
        expectedSec: null
      },
      {
        provider: 'plin_ibk',
        text: 'Recibiste un Plin de Jorge Silva por S/ 80',
        expectedCents: 8000,
        expectedSec: null
      },
      {
        provider: 'plin_bbva',
        text: 'Elena Castro te transfirió un Plin por S/ 14.90',
        expectedCents: 1490,
        expectedSec: null
      },
      {
        provider: 'plin_scotia',
        text: 'Mario Paredes te envió S/ 60.00 vía Plin',
        expectedCents: 6000,
        expectedSec: null
      },
      {
        provider: 'plin_banbif',
        text: 'Lucia Vega te envió un Plin de S/ 32.50',
        expectedCents: 3250,
        expectedSec: null
      }
    ];

    for (const sample of samples) {
      const rule = bundle.rules.find((r: { provider: string }) => r.provider === sample.provider);
      expect(rule).toBeTruthy();
      const parsed = testNotificationAgainstPattern({
        pattern: rule.pattern,
        groupsMap: rule.groups_map,
        text: sample.text,
        ignorePatterns: bundle.ignore_patterns
      });
      expect(parsed.matched).toBe(true);
      expect(parsed.amount_cents).toBe(sample.expectedCents);
      expect(parsed.security_code).toBe(sample.expectedSec);
    }

    // Outgoing transfer must be ignored
    const yapeRule = bundle.rules.find((r: { provider: string }) => r.provider === 'yape');
    const outgoing = testNotificationAgainstPattern({
      pattern: yapeRule.pattern,
      groupsMap: yapeRule.groups_map,
      text: 'Yapeaste S/ 20.00 a Juan Perez',
      ignorePatterns: bundle.ignore_patterns
    });
    expect(outgoing.ignored).toBe(true);
    expect(outgoing.matched).toBe(false);

    // Quick pause 1h -> payment saved as suppressed_schedule and NOT relayed
    const pauseUntil = new Date(Date.now() + 3600_000).toISOString();
    const sPause = signPatch(reg.device_id, reg.device_secret, '/v1/tenant/settings', {
      pin: '1122',
      quick_pause_until: pauseUntil
    });
    await ctx.app.inject({
      method: 'PATCH',
      url: '/v1/tenant/settings',
      headers: { authorization: `Bearer ${reg.access_token}`, ...sPause.headers },
      payload: sPause.rawBody
    });

    const pPaused = {
      client_event_id: crypto.randomUUID(),
      notification_key_hash: sha256Hex('pause-k1'),
      text_hash: sha256Hex('Personal transfer'),
      content_fingerprint: sha256Hex('yape|5000|primo|'),
      provider: 'yape',
      amount_cents: 5000,
      currency: 'PEN',
      sender_name: 'Primo',
      occurred_at_ms: Date.now()
    };
    const sPay = signPost(reg.device_id, reg.device_secret, '/v1/payments/ingest', pPaused);
    const rPay = await ctx.app.inject({
      method: 'POST',
      url: '/v1/payments/ingest',
      headers: { authorization: `Bearer ${reg.access_token}`, ...sPay.headers },
      payload: sPay.rawBody
    });
    expect(rPay.statusCode).toBe(201);
    expect(rPay.json().status).toBe('suppressed_schedule');
    expect(rPay.json().relayed).toBe(false);
    expect(rPay.json().reason).toBe('quick_pause');
  });
});
