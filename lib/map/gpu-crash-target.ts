/**
 * Crash-learned GPU target for touch devices (approved by the user, Nov 2026): iOS killed the God's Eye tab with the ledger at
 * 187-237 MB, well under the 512 MB phone target, so after a crash that phone's target drops to 75% of the ledger total it held
 * at the crash, ratcheting down on later crashes, never below a floor, for 24 h. The ledger then sheds tiles and pauses LiDAR
 * earlier; no layer is removed.
 */
const MB = 1024 * 1024;
export const GPU_CAP_KEY = 'ga-gpu-crash-target';
export const GPU_CAP_FRACTION = 0.75;
export const GPU_CAP_FLOOR_BYTES = 128 * MB;
export const GPU_CAP_TTL_MS = 24 * 60 * 60_000;

export interface GpuCap { bytes: number; at: number }

export function nextGpuCap(prev: GpuCap | null, crashMB: number | null, now: number): GpuCap | null {
  const live = prev && now - prev.at < GPU_CAP_TTL_MS ? prev : null;
  if (crashMB === null || !Number.isFinite(crashMB) || crashMB <= 0) return live;
  const bytes = Math.max(GPU_CAP_FLOOR_BYTES, Math.floor(crashMB * MB * GPU_CAP_FRACTION));
  return { bytes: live ? Math.min(live.bytes, bytes) : bytes, at: now };
}

export function parseGpuCap(raw: string | null): GpuCap | null {
  try {
    const c = JSON.parse(raw ?? 'null') as GpuCap | null;
    return c && Number.isFinite(c.bytes) && Number.isFinite(c.at) && c.bytes > 0 ? { bytes: c.bytes, at: c.at } : null;
  } catch {
    return null;
  }
}

export function recordGpuCrash(crashMB: number | null, now = Date.now()): void {
  try {
    const next = nextGpuCap(parseGpuCap(localStorage.getItem(GPU_CAP_KEY)), crashMB, now);
    if (next) localStorage.setItem(GPU_CAP_KEY, JSON.stringify(next));
  } catch { /* storage unavailable */ }
}

/** The learned target in bytes, or Infinity when none is live. */
export function gpuCrashTarget(now = Date.now()): number {
  try {
    const c = parseGpuCap(localStorage.getItem(GPU_CAP_KEY));
    return c && now - c.at < GPU_CAP_TTL_MS ? c.bytes : Infinity;
  } catch {
    return Infinity;
  }
}

/** A target lowered to the learned one on touch devices; desktops keep theirs. */
export const withGpuCrashTarget = (targetBytes: number, touch: boolean, now = Date.now()): number => (touch ? Math.min(targetBytes, gpuCrashTarget(now)) : targetBytes);
