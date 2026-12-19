import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type AppConfig } from './config.js';
import { createAuthHooks } from './middleware/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDeviceRoutes } from './routes/devices.js';
import { registerPaymentRoutes } from './routes/payments.js';
import { registerRealtimeRoutes } from './routes/realtime.js';
import { registerRegexRoutes } from './routes/regex.js';
import { FirebaseFcmSender, type FcmSender } from './services/fcmService.js';
import {
  FirebaseAdminTokenVerifier,
  type FirebaseTokenVerifier
} from './services/firebaseAuthService.js';
import { RealtimeService } from './services/realtimeService.js';
import { SubscriptionWatchdog } from './services/subscriptionWatchdog.js';
import { MemoryStore } from './store/memoryStore.js';
import { PostgresRedisStore } from './store/pgRedisStore.js';
import type { BackendStore } from './store/store.js';

export interface BuildAppOptions {
  config?: Partial<AppConfig>;
  store?: BackendStore;
  fcm?: FcmSender;
  firebaseVerifier?: FirebaseTokenVerifier;
  logger?: boolean;
}

export interface AppContext {
  app: FastifyInstance;
  config: AppConfig;
  store: BackendStore;
  realtime: RealtimeService;
  watchdog: SubscriptionWatchdog;
  fcm: FcmSender;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

export function sanitizeUrlForLogs(rawUrl: string): string {
  return rawUrl.replace(/([?&]token=)[^&]+/gi, '$1[REDACTED]');
}

export async function buildApp(options: BuildAppOptions = {}): Promise<AppContext> {
  const config = loadConfig(options.config);
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: config.nodeEnv === 'production' ? 'info' : 'info',
            redact: [
              'req.headers.authorization',
              'req.headers["x-admin-key"]',
              'req.headers["x-owner-pin"]',
              'req.headers["x-signature"]'
            ],
            serializers: {
              req(req) {
                return {
                  method: req.method,
                  url: sanitizeUrlForLogs(req.url),
                  remoteAddress: req.ip
                };
              }
            }
          }
  });

  // Preserve exact raw body bytes for HMAC-SHA256 verification
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    const rawBuf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    req.rawBody = rawBuf;
    if (rawBuf.length === 0) {
      return done(null, {});
    }
    try {
      const parsed = JSON.parse(rawBuf.toString('utf8'));
      done(null, parsed);
    } catch (err) {
      done(err as Error);
    }
  });

  await app.register(cors, {
    origin: config.corsOrigins.length > 0 ? config.corsOrigins : true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Admin-Key',
      'X-Device-Id',
      'X-Timestamp',
      'X-Nonce',
      'X-Signature',
      'X-Owner-Pin'
    ]
  });

  await app.register(websocket);

  const store =
    options.store ??
    (config.storageDriver === 'memory'
      ? new MemoryStore()
      : new PostgresRedisStore({
          databaseUrl: config.databaseUrl,
          redisUrl: config.redisUrl,
          pgSsl: config.pgSsl,
          pgSslRejectUnauthorized: config.pgSslRejectUnauthorized,
          redisTlsRejectUnauthorized: config.redisTlsRejectUnauthorized
        }));

  await store.init();

  const fcm = options.fcm ?? new FirebaseFcmSender(config.firebaseServiceAccountJson, app.log);
  const firebaseVerifier =
    options.firebaseVerifier ??
    new FirebaseAdminTokenVerifier({
      serviceAccountJson: config.firebaseServiceAccountJson,
      projectId: config.firebaseProjectId
    });

  const realtime = new RealtimeService(store, config.heartbeatSweepMs);
  await realtime.start();

  const watchdog = new SubscriptionWatchdog(
    store,
    realtime,
    fcm,
    config.graceHours,
    config.subscriptionSweepMs
  );
  watchdog.start();

  const auth = createAuthHooks(config, store);

  app.get('/health', async () => ({
    brand: 'PagoAlert',
    status: 'ok',
    storage: config.storageDriver,
    timestamp: new Date().toISOString()
  }));

  app.get('/health/ready', async (_request, reply) => {
    const readiness = await store.checkReady();
    if (!readiness.ok) {
      return reply.code(503).send({
        brand: 'PagoAlert',
        status: 'not_ready',
        ...readiness,
        timestamp: new Date().toISOString()
      });
    }
    return reply.send({
      brand: 'PagoAlert',
      status: 'ready',
      ...readiness,
      timestamp: new Date().toISOString()
    });
  });

  app.get('/v1/public-config', async () => ({
    brand: 'PagoAlert',
    invite_code_required: Boolean(config.ownerInviteCode),
    firebase: config.firebaseWebConfig,
    terms_version: '2026-12-v1'
  }));

  await registerAuthRoutes(app, config, store, realtime, firebaseVerifier, auth);
  await registerDeviceRoutes(app, config, store, realtime, auth);
  await registerPaymentRoutes(app, config, store, realtime, fcm, auth);
  await registerRegexRoutes(app, store, auth);
  await registerRealtimeRoutes(app, config, store, realtime);
  await registerAdminRoutes(app, config, store, realtime, auth);

  if (config.serveWeb) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const resolvedDist = path.resolve(
      config.webDistDir ?? path.resolve(here, '../../admin-web/dist')
    );

    app.setNotFoundHandler(async (request, reply) => {
      const reqPath = request.url.split('?')[0];
      if (
        request.method !== 'GET' ||
        reqPath.startsWith('/v1/') ||
        reqPath.startsWith('/health')
      ) {
        return reply.code(404).send({ error: 'Not Found' });
      }

      const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const candidate = path.resolve(resolvedDist, relPath);
      if (candidate !== resolvedDist && !candidate.startsWith(resolvedDist + path.sep)) {
        return reply.code(403).send({ error: 'Forbidden' });
      }

      try {
        const stat = await fs.stat(candidate);
        if (stat.isFile()) {
          const ext = path.extname(candidate).toLowerCase();
          const content = await fs.readFile(candidate);
          reply.type(MIME_TYPES[ext] ?? 'application/octet-stream');
          if (reqPath.startsWith('/assets/')) {
            reply.header('Cache-Control', 'public, max-age=31536000, immutable');
          }
          return reply.send(content);
        }
      } catch {
        // Fall back to SPA index.html (including /admin and other SPA routes)
      }

      try {
        const indexHtml = await fs.readFile(path.join(resolvedDist, 'index.html'));
        reply.type('text/html; charset=utf-8');
        reply.header('Cache-Control', 'no-cache');
        return reply.send(indexHtml);
      } catch {
        return reply.code(404).send({ error: 'Web frontend bundle not found' });
      }
    });
  }

  app.addHook('onClose', async () => {
    watchdog.stop();
    await realtime.stop();
    await store.close();
  });

  return { app, config, store, realtime, watchdog, fcm };
}
