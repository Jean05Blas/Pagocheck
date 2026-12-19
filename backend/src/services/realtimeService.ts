import type { BackendStore } from '../store/store.js';
import type { DeviceRole, HeartbeatStatus, RealtimeMessage } from '../types.js';
import { computeHeartbeatStatus } from '../utils/time.js';

export interface WsLikeSocket {
  readyState: number;
  send(data: string): void;
  ping(): void;
  close(code?: number, data?: string): void;
  terminate(): void;
  on(event: 'pong' | 'close' | 'error', listener: (...args: unknown[]) => void): void;
}

interface SocketMeta {
  socket: WsLikeSocket;
  deviceId: string;
  tenantId: string;
  registerId: string;
  role: DeviceRole;
  isAlive: boolean;
}

export class RealtimeService {
  private socketsByDevice = new Map<string, Set<SocketMeta>>();
  private socketsByChannel = new Map<string, Set<SocketMeta>>();
  private lastKnownOwnerStatus = new Map<string, HeartbeatStatus>();
  private unsubscribeStore?: () => Promise<void>;
  private pingTimer?: NodeJS.Timeout;
  private sweepTimer?: NodeJS.Timeout;

  constructor(
    private store: BackendStore,
    private heartbeatSweepMs = 30_000
  ) {}

  static registerChannel(tenantId: string, registerId: string): string {
    return `tenant:${tenantId}:reg:${registerId}`;
  }

  static webRegisterChannel(tenantId: string, registerId: string): string {
    return `web:${tenantId}:reg:${registerId}`;
  }

  static deviceChannel(deviceId: string): string {
    return `device:${deviceId}`;
  }

  async start(): Promise<void> {
    this.unsubscribeStore = await this.store.subscribeRealtime((channel, msg) => {
      this.deliverLocal(channel, msg);
    });

    this.pingTimer = setInterval(() => {
      for (const set of this.socketsByDevice.values()) {
        for (const meta of set) {
          if (!meta.isAlive) {
            try {
              meta.socket.terminate();
            } catch {
              // ignore
            }
            continue;
          }
          meta.isAlive = false;
          try {
            meta.socket.ping();
          } catch {
            // ignore
          }
        }
      }
    }, 25_000);
    this.pingTimer.unref();

    this.sweepTimer = setInterval(() => {
      void this.sweepOwnerHeartbeats();
    }, this.heartbeatSweepMs);
    this.sweepTimer.unref();
  }

  async stop(): Promise<void> {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    if (this.unsubscribeStore) await this.unsubscribeStore();
    for (const set of this.socketsByDevice.values()) {
      for (const meta of set) {
        try {
          meta.socket.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
      }
    }
    this.socketsByDevice.clear();
    this.socketsByChannel.clear();
  }

  registerConnection(
    socket: WsLikeSocket,
    params: { deviceId: string; tenantId: string; registerId: string; role: DeviceRole }
  ): void {
    const meta: SocketMeta = {
      socket,
      deviceId: params.deviceId,
      tenantId: params.tenantId,
      registerId: params.registerId,
      role: params.role,
      isAlive: true
    };

    const devSet = this.socketsByDevice.get(params.deviceId) ?? new Set<SocketMeta>();
    devSet.add(meta);
    this.socketsByDevice.set(params.deviceId, devSet);

    const regChan = RealtimeService.registerChannel(params.tenantId, params.registerId);
    const devChan = RealtimeService.deviceChannel(params.deviceId);
    const channels = [regChan, devChan];
    if (params.role === 'owner_web') {
      channels.push(RealtimeService.webRegisterChannel(params.tenantId, params.registerId));
    }
    for (const chan of channels) {
      const chanSet = this.socketsByChannel.get(chan) ?? new Set<SocketMeta>();
      chanSet.add(meta);
      this.socketsByChannel.set(chan, chanSet);
    }

    socket.on('pong', () => {
      meta.isAlive = true;
    });

    const cleanup = () => {
      devSet.delete(meta);
      if (devSet.size === 0) this.socketsByDevice.delete(params.deviceId);
      for (const chan of channels) {
        const chanSet = this.socketsByChannel.get(chan);
        if (chanSet) {
          chanSet.delete(meta);
          if (chanSet.size === 0) this.socketsByChannel.delete(chan);
        }
      }
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  private deliverLocal(channel: string, msg: RealtimeMessage): void {
    const targets = this.socketsByChannel.get(channel);
    if (!targets || targets.size === 0) return;

    const payload = JSON.stringify(msg);
    for (const meta of targets) {
      if (meta.socket.readyState === 1 /* OPEN */) {
        meta.socket.send(payload);
      }
      if (msg.type === 'device.revoked') {
        setTimeout(() => {
          try {
            meta.socket.close(4001, 'Device revoked');
          } catch {
            // ignore
          }
        }, 50).unref();
        setTimeout(() => {
          try {
            meta.socket.terminate();
          } catch {
            // ignore
          }
        }, 500).unref();
      }
    }
  }

  async publishToRegister(
    tenantId: string,
    registerId: string,
    msg: RealtimeMessage
  ): Promise<void> {
    await this.store.publishRealtime(RealtimeService.registerChannel(tenantId, registerId), msg);
  }

  async publishToWebRegister(
    tenantId: string,
    registerId: string,
    msg: RealtimeMessage
  ): Promise<void> {
    await this.store.publishRealtime(RealtimeService.webRegisterChannel(tenantId, registerId), msg);
  }

  async publishToDevice(deviceId: string, msg: RealtimeMessage): Promise<void> {
    await this.store.publishRealtime(RealtimeService.deviceChannel(deviceId), msg);
  }

  async disconnectDevice(deviceId: string, code = 4001, reason = 'Device revoked'): Promise<void> {
    const msg: RealtimeMessage = {
      type: 'device.revoked',
      emitted_at: Date.now(),
      data: { device_id: deviceId, reason }
    };
    await this.publishToDevice(deviceId, msg);
    const set = this.socketsByDevice.get(deviceId);
    if (!set) return;
    for (const meta of set) {
      setTimeout(() => {
        try {
          meta.socket.close(code, reason);
        } catch {
          // ignore
        }
      }, 100).unref();
      setTimeout(() => {
        try {
          meta.socket.terminate();
        } catch {
          // ignore
        }
      }, 600).unref();
    }
  }

  async recordOwnerHeartbeatTransition(
    tenantId: string,
    registerId: string,
    status: HeartbeatStatus,
    nlsConnected: boolean
  ): Promise<void> {
    const key = `${tenantId}:${registerId}`;
    const prev = this.lastKnownOwnerStatus.get(key);
    this.lastKnownOwnerStatus.set(key, status);
    if (prev !== status) {
      await this.publishToRegister(tenantId, registerId, {
        type: 'owner.status',
        emitted_at: Date.now(),
        data: {
          status,
          nls_connected: nlsConnected
        }
      });
    }
  }

  async sweepOwnerHeartbeats(nowMs = Date.now()): Promise<void> {
    const hbs = await this.store.getAllOwnerHeartbeats();
    for (const hb of hbs) {
      const status = computeHeartbeatStatus(hb, nowMs);
      await this.recordOwnerHeartbeatTransition(
        hb.tenant_id,
        hb.register_id,
        status,
        hb.nls_connected
      );
    }
  }
}
