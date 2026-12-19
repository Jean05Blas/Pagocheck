import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { createAuthHooks } from '../middleware/auth.js';
import type { FcmSender } from '../services/fcmService.js';
import type { RealtimeService } from '../services/realtimeService.js';
import type { BackendStore } from '../store/store.js';
import { getLimaStartOfDayMs, isDeviceMutedNow, isDevicePausedNow } from '../utils/time.js';

const ingestPaymentSchema = z.object({
  client_event_id: z.string().uuid(),
  notification_key_hash: z.string().regex(/^[a-fA-F0-9]{64}$/, 'Must be 64-char SHA-256 hex'),
  text_hash: z.string().regex(/^[a-fA-F0-9]{64}$/, 'Must be 64-char SHA-256 hex'),
  content_fingerprint: z.string().regex(/^[a-fA-F0-9]{64}$/, 'Must be 64-char SHA-256 hex'),
  provider: z.string().trim().min(2).max(32),
  amount_cents: z.number().int().min(0).max(100_000_000),
  currency: z.string().trim().length(3).default('PEN'),
  sender_name: z.string().trim().min(1).max(120),
  security_code: z.string().trim().max(8).nullable().optional(),
  occurred_at_ms: z.number().int().positive(),
  is_grouped_summary: z.boolean().optional().default(false)
});

export async function registerPaymentRoutes(
  app: FastifyInstance,
  config: AppConfig,
  store: BackendStore,
  realtime: RealtimeService,
  fcm: FcmSender,
  auth: ReturnType<typeof createAuthHooks>
): Promise<void> {
  const ownerListenerOnly = auth.requireRole('owner_listener');
  const anyOwner = auth.requireAnyRole(['owner_listener', 'owner_web']);
  const workerOnly = auth.requireRole('worker_speaker');

  app.post(
    '/v1/payments/ingest',
    { preHandler: [auth.authenticateJwt, ownerListenerOnly, auth.verifyHmacSignature] },
    async (request, reply) => {
      const parsed = ingestPaymentSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }

      const claims = request.auth!;
      const body = parsed.data;
      const nowMs = Date.now();
      const rawSecCode = body.security_code?.trim() || null;

      const result = await store.ingestPayment({
        tenant_id: claims.tid,
        branch_id: claims.bid,
        register_id: claims.rid,
        source_device_id: claims.sub,
        provider: body.provider,
        amount_cents: body.amount_cents,
        currency: body.currency.toUpperCase(),
        sender_name: body.sender_name,
        has_security_code: Boolean(rawSecCode),
        occurred_at_ms: body.occurred_at_ms,
        client_event_id: body.client_event_id,
        notification_key_hash: body.notification_key_hash.toLowerCase(),
        text_hash: body.text_hash.toLowerCase(),
        content_fingerprint: body.content_fingerprint.toLowerCase(),
        is_grouped_summary: body.is_grouped_summary,
        trial_days: config.trialDays,
        now_ms: nowMs
      });

      if (result.is_duplicate) {
        return reply.code(200).send({
          payment_id: result.payment.id,
          status: result.payment.status,
          relayed: false,
          reason: result.duplicate_reason
        });
      }

      // Implicit heartbeat refresh on real owner activity
      await store.upsertHeartbeat(
        {
          device_id: claims.sub,
          tenant_id: claims.tid,
          register_id: claims.rid,
          role: 'owner_listener',
          battery_pct: 100,
          network_type: 'active',
          nls_connected: true,
          last_seen_at: new Date(nowMs).toISOString(),
          last_seen_ms: nowMs
        },
        210
      );
      await realtime.recordOwnerHeartbeatTransition(claims.tid, claims.rid, 'online', true);

      if (result.trial_just_started) {
        await store.addAuditLog({
          tenant_id: claims.tid,
          actor_type: 'system',
          actor_id: claims.sub,
          action: 'subscription.trial_started',
          metadata: { payment_id: result.payment.id, trial_days: config.trialDays },
          ip: request.ip
        });
        await realtime.publishToRegister(claims.tid, claims.rid, {
          type: 'subscription.status',
          emitted_at: nowMs,
          data: { status: 'trial' }
        });
      }

      if (result.payment.status === 'suppressed_expired') {
        await store.addAuditLog({
          tenant_id: claims.tid,
          actor_type: 'system',
          actor_id: claims.sub,
          action: 'payment.suppressed_expired',
          metadata: { payment_id: result.payment.id, amount_cents: result.payment.amount_cents },
          ip: request.ip
        });
        await realtime.publishToRegister(claims.tid, claims.rid, {
          type: 'subscription.status',
          emitted_at: nowMs,
          data: {
            status: 'suspended',
            message: 'SERVICIO PAUSADO — Revisar Yape/Plin manualmente'
          }
        });
      }

      if (result.relayed) {
        // Ephemeral 30-min Redis storage ONLY when owner toggle is ON (never in Postgres/logs)
        let ephemeralSecCode: string | null = null;
        if (result.show_security_code && rawSecCode && !body.is_grouped_summary) {
          ephemeralSecCode = rawSecCode;
          await store.setEphemeralSecurityCode(result.payment.id, rawSecCode, 1800);
        }

        const eventType = body.is_grouped_summary ? 'payment.grouped_summary' : 'payment.new';
        const baseEventPayload = {
          id: result.payment.id,
          provider: result.payment.provider,
          amount_cents: result.payment.amount_cents,
          currency: result.payment.currency,
          sender_name: result.payment.sender_name,
          security_code: ephemeralSecCode,
          occurred_at_ms: result.payment.occurred_at_ms,
          is_grouped_summary: result.payment.is_grouped_summary
        };

        const workers = await store.getActiveWorkersForRegister(claims.tid, claims.rid);
        const fcmTokensToNotify: string[] = [];
        const deliveries: Array<Promise<unknown>> = [
          // Owner Web Portal always sees live payments on its dedicated register channel
          realtime.publishToWebRegister(claims.tid, claims.rid, {
            type: eventType,
            event_id: result.payment.id,
            emitted_at: nowMs,
            data: { ...baseEventPayload, muted: false }
          })
        ];

        // Per-worker delivery on individual device:{id} channel (respects pause vs mute vs normal)
        for (const w of workers) {
          if (isDevicePausedNow(w, nowMs)) {
            continue; // Paused: NO WS event and NO FCM
          }
          const muted = isDeviceMutedNow(w, nowMs);
          deliveries.push(
            realtime.publishToDevice(w.id, {
              type: eventType,
              event_id: result.payment.id,
              emitted_at: nowMs,
              data: { ...baseEventPayload, muted }
            })
          );
          if (!muted && w.fcm_token) {
            fcmTokensToNotify.push(w.fcm_token);
          }
        }

        if (fcmTokensToNotify.length > 0) {
          deliveries.push(
            fcm.sendHighPriorityData(fcmTokensToNotify, {
              event_id: result.payment.id,
              type: eventType,
              provider: result.payment.provider,
              amount_cents: String(result.payment.amount_cents),
              currency: result.payment.currency,
              sender_name: result.payment.sender_name,
              security_code: ephemeralSecCode ?? undefined,
              occurred_at_ms: String(result.payment.occurred_at_ms),
              emitted_at: String(nowMs),
              is_grouped_summary: String(result.payment.is_grouped_summary)
            })
          );
        }

        await Promise.all(deliveries);
      }

      return reply.code(201).send({
        payment_id: result.payment.id,
        status: result.payment.status,
        relayed: result.relayed,
        reason: result.reason
      });
    }
  );

  // Worker view: ONLY today's individual items, NEVER financial totals
  app.get(
    '/v1/payments/today',
    { preHandler: [auth.authenticateJwt, workerOnly] },
    async (request) => {
      const claims = request.auth!;
      const query = request.query as { since_ts?: string };
      const sinceTs = Number(query.since_ts ?? 0) || 0;
      const nowMs = Date.now();
      const todayStartMs = getLimaStartOfDayMs(nowMs);

      const [tenant, workerDevice, items] = await Promise.all([
        store.getTenantById(claims.tid),
        store.getDeviceById(claims.sub),
        store.getWorkerTodayPayments(claims.tid, claims.rid, sinceTs, todayStartMs)
      ]);

      const isPaused = workerDevice ? isDevicePausedNow(workerDevice, nowMs) : false;
      const isMuted = workerDevice ? isDeviceMutedNow(workerDevice, nowMs) : false;
      const showSecCode = Boolean(tenant?.settings.show_security_code);

      const enriched = isPaused
        ? []
        : await Promise.all(
            items.map(async (p) => ({
              id: p.id,
              provider: p.provider,
              amount_cents: p.amount_cents,
              currency: p.currency,
              sender_name: p.sender_name,
              security_code:
                showSecCode && p.has_security_code
                  ? await store.getEphemeralSecurityCode(p.id)
                  : null,
              occurred_at_ms: p.occurred_at_ms,
              is_grouped_summary: p.is_grouped_summary
            }))
          );

      return {
        items: enriched,
        device_state: {
          alias: workerDevice?.alias ?? null,
          is_muted: isMuted,
          muted_until: workerDevice?.muted_until ?? null,
          is_paused: isPaused,
          paused_until: workerDevice?.paused_until ?? null
        }
      };
    }
  );

  // Owner view: today/yesterday/7d totals + subscription info + settings
  app.get(
    '/v1/payments/summary',
    { preHandler: [auth.authenticateJwt, anyOwner] },
    async (request) => {
      return store.getOwnerPaymentsSummary(request.auth!.tid);
    }
  );
}
