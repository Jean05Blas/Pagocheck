import type { BackendStore, WatchdogTransition } from '../store/store.js';
import type { FcmSender } from './fcmService.js';
import type { RealtimeService } from './realtimeService.js';

export class SubscriptionWatchdog {
  private timer?: NodeJS.Timeout;

  constructor(
    private store: BackendStore,
    private realtime: RealtimeService,
    private fcm: FcmSender,
    private graceHours: number,
    private sweepIntervalMs = 900_000
  ) {}

  start(): void {
    if (this.sweepIntervalMs <= 0) return;
    this.timer = setInterval(() => {
      void this.runOnce(Date.now());
    }, this.sweepIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async runOnce(nowMs = Date.now()): Promise<WatchdogTransition[]> {
    const transitions = await this.store.evaluateSubscriptionsWatchdog(nowMs, this.graceHours);

    for (const tr of transitions) {
      const action =
        tr.reason === 'entered_grace'
          ? 'subscription.entered_grace'
          : 'subscription.suspended_night_window';
      const message =
        tr.reason === 'entered_grace'
          ? `Tu suscripción venció. Tienes ${this.graceHours}h de gracia antes de pausar el servicio.`
          : 'SERVICIO PAUSADO — Revisar Yape/Plin manualmente';

      await this.store.addAuditLog({
        tenant_id: tr.tenant_id,
        actor_type: 'system',
        actor_id: 'subscription_watchdog',
        action,
        metadata: {
          previous_status: tr.previous_status,
          new_status: tr.new_status,
          grace_until: tr.grace_until ?? null
        }
      });

      for (const rid of tr.register_ids) {
        await this.realtime.publishToRegister(tr.tenant_id, rid, {
          type: 'subscription.status',
          emitted_at: nowMs,
          data: {
            status: tr.new_status,
            reason: tr.reason,
            grace_until: tr.grace_until ?? null,
            message
          }
        });

        if (tr.new_status === 'suspended') {
          const workerTokens = await this.store.getActiveWorkerFcmTokens(tr.tenant_id, rid);
          if (workerTokens.length > 0) {
            await this.fcm.sendHighPriorityData(workerTokens, {
              event_id: `sub-susp-${tr.tenant_id}-${nowMs}`,
              type: 'subscription.status',
              emitted_at: String(nowMs),
              message
            });
          }
        }
      }
    }

    return transitions;
  }
}
