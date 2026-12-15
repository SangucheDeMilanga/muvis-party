/** While playing: nudge band / hard seek (seconds). */
export const SYNC_SOFT_SEC = 0.04;
export const SYNC_HARD_SEC = 0.12;
/** When paused: always snap if off by more than this. */
export const SYNC_PAUSE_EPS_SEC = 0.02;
export const SYNC_RATE_FAST = 1.04;
export const SYNC_RATE_SLOW = 0.96;
/** Server schedules play this far ahead so peers receive the packet first. */
export const PLAY_AT_LEAD_MS = 120;

export function estimateTargetTime(
  time: number,
  playing: boolean,
  updatedAt: number | undefined,
  clockOffsetMs: number,
  playAt?: number | null
): number {
  if (!playing) return time;
  const serverNow = Date.now() + clockOffsetMs;
  if (typeof playAt === "number" && Number.isFinite(playAt)) {
    if (serverNow < playAt) return time;
    return time + (serverNow - playAt) / 1000;
  }
  if (!updatedAt) return time;
  return time + Math.max(0, (serverNow - updatedAt) / 1000);
}

/**
 * Soft drift → speed nudge. Hard drift → caller should seek and use rate 1.
 * deltaSec = target - current (positive = local is behind).
 */
export function computePlaybackRate(deltaSec: number, playing: boolean): number {
  if (!playing) return 1;
  const abs = Math.abs(deltaSec);
  if (abs <= SYNC_SOFT_SEC || abs >= SYNC_HARD_SEC) return 1;
  return deltaSec > 0 ? SYNC_RATE_FAST : SYNC_RATE_SLOW;
}

/** Update clock offset from a ping/pong round trip (NTP-style). */
export function updateClockOffset(
  t0: number,
  t1: number,
  t2: number,
  prevOffsetMs: number
): number {
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || !Number.isFinite(t2)) {
    return prevOffsetMs;
  }
  const sample = t1 - (t0 + t2) / 2;
  if (!Number.isFinite(sample)) return prevOffsetMs;
  if (!Number.isFinite(prevOffsetMs) || prevOffsetMs === 0) return sample;
  return prevOffsetMs * 0.7 + sample * 0.3;
}

/** Drop stale packets after out-of-order / delayed delivery. */
export function isStaleSeq(incoming: number | undefined, lastApplied: number): boolean {
  if (typeof incoming !== "number" || !Number.isFinite(incoming)) return false;
  return incoming < lastApplied;
}
