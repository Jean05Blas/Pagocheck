import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { RealtimeService } from '../services/realtimeService.js';
import type { BackendStore } from '../store/store.js';
import type { JwtClaims } from '../types.js';
import { verifyAccessToken } from '../utils/crypto.js';
import { computeHeartbeatStatus } from '../utils/time.js';

export async function registerRealtimeRoutes(
  app: FastifyInstance,
  config: AppConfig,
  store: BackendStore,
  realtime: RealtimeService
): Promise<void> {
  app.get('/v1/realtime', { websocket: true }, async (socket, request) => {
    const query = request.query as { token?: string };
    const token = query.token;
    if (!token) {
      socket.close(4001, 'Missing token');
      return;
    }

    let claims: JwtClaims;
    try {
      claims = verifyAccessToken(token, config.jwtSecret);
    } catch {
      socket.close(4001, 'Invalid or expired token');
      return;
    }

    if (claims.role === 'admin_web') {
      socket.close(4001, 'Admin token cannot open tenant realtime socket');
      return;
    }

    const revoked =
      claims.role === 'owner_web'
        ? await store.isWebSessionRevoked(claims.sub)
        : await store.isDeviceRevoked(claims.sub);
    if (revoked) {
      socket.close(4001, 'Session or device revoked');
      return;
    }

    realtime.registerConnection(socket, {
      deviceId: claims.sub,
      tenantId: claims.tid,
      registerId: claims.rid,
      role: claims.role
    });

    // Push immediate state snapshots upon connecting
    const [hb, tenant, device] = await Promise.all([
      store.getOwnerHeartbeat(claims.tid, claims.rid),
      store.getTenantById(claims.tid),
      claims.role === 'worker_speaker' ? store.getDeviceById(claims.sub) : Promise.resolve(null)
    ]);

    const hbStatus = computeHeartbeatStatus(hb);
    socket.send(
      JSON.stringify({
        type: 'owner.status',
        emitted_at: Date.now(),
        data: {
          status: hbStatus,
          nls_connected: hb ? hb.nls_connected : false
        }
      })
    );

    if (device) {
      socket.send(
        JSON.stringify({
          type: 'device.settings',
          emitted_at: Date.now(),
          data: {
            device_id: device.id,
            alias: device.alias,
            is_muted: device.is_muted,
            muted_until: device.muted_until,
            is_paused: device.is_paused,
            paused_until: device.paused_until
          }
        })
      );
    }

    if (tenant && tenant.status === 'suspended') {
      socket.send(
        JSON.stringify({
          type: 'subscription.status',
          emitted_at: Date.now(),
          data: {
            status: 'suspended',
            message: 'SERVICIO PAUSADO — Revisar Yape/Plin manualmente'
          }
        })
      );
    }
  });
}
