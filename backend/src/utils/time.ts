import type { Device, HeartbeatSnapshot, HeartbeatStatus, TenantSettings } from '../types.js';

const LIMA_OFFSET_MS = -5 * 60 * 60 * 1000; // Peru UTC-5 (no DST)
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the UTC epoch ms corresponding to 00:00:00.000 in America/Lima for the day of `nowMs`.
 */
export function getLimaStartOfDayMs(nowMs = Date.now()): number {
  const shifted = nowMs + LIMA_OFFSET_MS;
  const startOfShiftedDay = Math.floor(shifted / DAY_MS) * DAY_MS;
  return startOfShiftedDay - LIMA_OFFSET_MS;
}

export function getLimaYesterdayRangeMs(nowMs = Date.now()): { startMs: number; endMs: number } {
  const todayStart = getLimaStartOfDayMs(nowMs);
  return {
    startMs: todayStart - DAY_MS,
    endMs: todayStart
  };
}

export function getLimaLast7DaysStartMs(nowMs = Date.now()): number {
  const todayStart = getLimaStartOfDayMs(nowMs);
  return todayStart - 6 * DAY_MS;
}

function parseHhmmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

/**
 * Evaluates whether a payment should be announced right now according to quick_pause_until and active_hours (America/Lima).
 */
export function checkRelaySchedule(
  settings: TenantSettings,
  nowMs = Date.now()
): { allowed: boolean; reason?: 'quick_pause' | 'outside_active_hours' } {
  if (settings.quick_pause_until) {
    const pauseUntilMs = Date.parse(settings.quick_pause_until);
    if (Number.isFinite(pauseUntilMs) && nowMs < pauseUntilMs) {
      return { allowed: false, reason: 'quick_pause' };
    }
  }

  const ah = settings.active_hours;
  if (!ah || !ah.enabled) {
    return { allowed: true };
  }

  const limaDate = new Date(nowMs + LIMA_OFFSET_MS);
  // getUTCDay(): 0 = Sunday .. 6 = Saturday -> convert to ISO 1 (Mon) .. 7 (Sun)
  const jsDay = limaDate.getUTCDay();
  const isoDay = jsDay === 0 ? 7 : jsDay;

  if (!ah.days.includes(isoDay)) {
    return { allowed: false, reason: 'outside_active_hours' };
  }

  const nowMinutes = limaDate.getUTCHours() * 60 + limaDate.getUTCMinutes();
  const startMin = parseHhmmToMinutes(ah.start_hhmm);
  const endMin = parseHhmmToMinutes(ah.end_hhmm);

  let inWindow = false;
  if (startMin <= endMin) {
    inWindow = nowMinutes >= startMin && nowMinutes <= endMin;
  } else {
    // Overnight window e.g. 22:00 - 06:00
    inWindow = nowMinutes >= startMin || nowMinutes <= endMin;
  }

  if (!inWindow) {
    return { allowed: false, reason: 'outside_active_hours' };
  }

  return { allowed: true };
}

export function getLimaHour(nowMs = Date.now()): number {
  const limaDate = new Date(nowMs + LIMA_OFFSET_MS);
  return limaDate.getUTCHours();
}

/**
 * Night suspension window: 03:00 - 04:59 America/Lima (never cut off during peak business hours).
 */
export function isInLimaNightSuspensionWindow(nowMs = Date.now()): boolean {
  const h = getLimaHour(nowMs);
  return h === 3 || h === 4;
}

/**
 * Thresholds anti-Doze:
 * - nls_connected === false => 'listener_down'
 * - 0..90s => 'online'
 * - 90..180s => 'verifying'
 * - >180s => 'offline'
 */
export function computeHeartbeatStatus(
  hb: HeartbeatSnapshot | null,
  nowMs = Date.now()
): HeartbeatStatus {
  if (!hb) return 'unknown';
  if (hb.role === 'owner_listener' && !hb.nls_connected) return 'listener_down';
  const elapsedMs = Math.max(0, nowMs - hb.last_seen_ms);
  if (elapsedMs <= 90_000) return 'online';
  if (elapsedMs <= 180_000) return 'verifying';
  return 'offline';
}

export function isDeviceMutedNow(device: Pick<Device, 'is_muted' | 'muted_until'>, nowMs = Date.now()): boolean {
  if (device.is_muted) return true;
  if (device.muted_until) {
    const until = Date.parse(device.muted_until);
    if (Number.isFinite(until) && until > nowMs) return true;
  }
  return false;
}

export function isDevicePausedNow(device: Pick<Device, 'is_paused' | 'paused_until'>, nowMs = Date.now()): boolean {
  if (device.is_paused) return true;
  if (device.paused_until) {
    const until = Date.parse(device.paused_until);
    if (Number.isFinite(until) && until > nowMs) return true;
  }
  return false;
}
