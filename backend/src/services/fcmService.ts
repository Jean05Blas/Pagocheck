import admin from 'firebase-admin';

export interface FcmDataPayload {
  event_id: string;
  type: 'payment.new' | 'payment.grouped_summary' | 'owner.status' | 'subscription.status';
  provider?: string;
  amount_cents?: string;
  currency?: string;
  sender_name?: string;
  security_code?: string;
  occurred_at_ms?: string;
  emitted_at: string;
  is_grouped_summary?: string;
  message?: string;
}

export interface FcmSender {
  sendHighPriorityData(tokens: string[], data: FcmDataPayload): Promise<number>;
}

export class FirebaseFcmSender implements FcmSender {
  private initialized = false;
  private logger?: { warn: (msg: string, ...args: unknown[]) => void; info: (msg: string) => void };

  constructor(
    serviceAccountJson?: string,
    logger?: { warn: (msg: string, ...args: unknown[]) => void; info: (msg: string) => void }
  ) {
    this.logger = logger;
    if (serviceAccountJson) {
      try {
        const parsed = JSON.parse(serviceAccountJson) as admin.ServiceAccount;
        if (admin.apps.length === 0) {
          admin.initializeApp({ credential: admin.credential.cert(parsed) });
        }
        this.initialized = true;
      } catch (err) {
        this.logger?.warn('Failed to initialize Firebase Admin SDK; FCM running in dry-run mode', err);
      }
    }
  }

  async sendHighPriorityData(tokens: string[], data: FcmDataPayload): Promise<number> {
    const cleanTokens = tokens.filter(Boolean);
    if (cleanTokens.length === 0) return 0;

    if (!this.initialized) {
      this.logger?.info(`[FCM dry-run] Would send high-priority data event ${data.event_id} to ${cleanTokens.length} token(s)`);
      return cleanTokens.length;
    }

    const cleanData: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined && v !== null) {
        cleanData[k] = String(v);
      }
    }

    // CRITICAL: priority='high', ttl=60s (no old audio hours later), NO collapseKey (never overwrite consecutive payments)
    const response = await admin.messaging().sendEachForMulticast({
      tokens: cleanTokens,
      data: cleanData,
      android: {
        priority: 'high',
        ttl: 60 * 1000
      }
    });

    return response.successCount;
  }
}
