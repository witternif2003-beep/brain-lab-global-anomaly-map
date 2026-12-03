/**
 * Crash-learned LiDAR ceiling for one device. Phone crash reports (PostHog `godseye_crash`, 30 Nov 2026) at street zoom showed
 * LiDAR climbing to 1.3–2.1 million points just before iOS reloaded the page, while the map's own GPU count sat near 60% of its
 * target. After such a crash, this device's LiDAR ceiling becomes 75% of the points it held when it crashed (ratcheting down over
 * repeated crashes, floor 250,000) for 24 h. LiDAR still draws; only its density is held below the level that crashed.
 */
export const LIDAR_CAP_KEY = 'ga-lidar-crash-cap';
export const LIDAR_CAP_FRACTION = 0.75;
export const LIDAR_CAP_FLOOR = 250_000;
/** Crashes with fewer LiDAR points than this were driven by something else (e.g. tiles), so they don't lower LiDAR. */
export const LIDAR_CAP_MIN_TRIGGER = 500_000;
export const LIDAR_CAP_TTL_MS = 24 * 60 * 60_000;

export interface LidarCap { points: number; at: number }

export function nextLidarCap(prev: LidarCap | null, crashPoints: number | null, now: number): LidarCap | null {
  const live = prev && now - prev.at < LIDAR_CAP_TTL_MS ? prev : null;
  if (crashPoints === null || !Number.isFinite(crashPoints) || crashPoints < LIDAR_CAP_MIN_TRIGGER) return live;
  const points = Math.max(LIDAR_CAP_FLOOR, Math.floor(crashPoints * LIDAR_CAP_FRACTION));
  return { points: live ? Math.min(live.points, points) : points, at: now };
}

export function parseLidarCap(raw: string | null): LidarCap | null {
  try {
    const c = JSON.parse(raw ?? 'null') as LidarCap | null;
    return c && Number.isFinite(c.points) && Number.isFinite(c.at) ? { points: c.points, at: c.at } : null;
  } catch {
    return null;
  }
}

/** Record a crash's LiDAR count (call once per detected crash). */
export function recordLidarCrash(crashPoints: number | null, now = Date.now()): void {
  try {
    const next = nextLidarCap(parseLidarCap(localStorage.getItem(LIDAR_CAP_KEY)), crashPoints, now);
    if (next) localStorage.setItem(LIDAR_CAP_KEY, JSON.stringify(next));
  } catch { /* storage unavailable */ }
}

/** This device's crash-learned LiDAR ceiling, or Infinity when none is active. */
export function lidarCrashCap(now = Date.now()): number {
  try {
    const c = parseLidarCap(localStorage.getItem(LIDAR_CAP_KEY));
    return c && now - c.at < LIDAR_CAP_TTL_MS ? c.points : Infinity;
  } catch {
    return Infinity;
  }
}
