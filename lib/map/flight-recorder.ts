import type { Map as MapLibreMap } from 'maplibre-gl';
import posthog from 'posthog-js';
import { qualityLatchEngaged } from './touch-gpu-budget';
import { recordLidarCrash } from './lidar-crash-cap';
import { recordGpuCrash } from './gpu-crash-target';

/**
 * Crash flight recorder: iOS Safari kills a tab that runs out of memory without any JavaScript event, so the map writes a small
 * sample of its memory state to localStorage every few seconds. If the next page load finds the ring without a clean exit, it sends
 * the last samples to PostHog as `godseye_crash`, so the state just before the crash can be read back.
 */
export interface FlightSample {
  t: number;
  zoom: number;
  pitch: number;
  gpuMB: number | null;
  gpuRatio: number | null;
  lidarPoints: number | null;
  deckMarkers: number | null;
  mapTiles: number;
  terrainTiles: number | null;
  heapMB: number | null;
  latched: boolean;
}
export interface FlightRing { clean: boolean; samples: FlightSample[] }

export const FLIGHT_KEY = 'ga-flight';
export const FLIGHT_SAMPLE_MS = 5_000;
export const FLIGHT_KEEP = 12;
/** A ring older than this is a tab closed long ago, not a crash. */
export const CRASH_MAX_AGE_MS = 10 * 60_000;
const MEMORY_EVENT_MS = 60_000;

export const pushSample = (ring: FlightRing, s: FlightSample, keep = FLIGHT_KEEP): FlightRing => ({ clean: false, samples: [...ring.samples, s].slice(-keep) });

/** The previous page's samples if it ended without a clean exit recently, else null. */
export function crashedRing(ring: FlightRing | null, now: number): FlightSample[] | null {
  const last = ring?.samples.at(-1);
  if (!ring || ring.clean || !last || now - last.t > CRASH_MAX_AGE_MS) return null;
  return ring.samples;
}

export function parseRing(raw: string | null): FlightRing | null {
  try {
    const r = JSON.parse(raw ?? 'null') as FlightRing | null;
    return r && Array.isArray(r.samples) ? { clean: !!r.clean, samples: r.samples } : null;
  } catch {
    return null;
  }
}

type W = Window & {
  __gaLedger?: { state?: { totalBytes: number; ratio: number } | null };
  __gaLidar?: { pointsDrawn?: number };
  __gaDeck?: { counts?: Record<string, number> };
};
type TM = { getIds?: () => string[]; _tiles?: Record<string, unknown> };
const tileCount = (m: TM): number => m.getIds?.().length ?? Object.keys(m._tiles ?? {}).length;

function sample(map: MapLibreMap): FlightSample {
  const w = window as W;
  const st = w.__gaLedger?.state;
  const counts = w.__gaDeck?.counts;
  const managers = (map as unknown as { style?: { tileManagers?: Record<string, TM> } }).style?.tileManagers ?? {};
  const terrain = (map as unknown as { terrain?: { tileManager?: TM } }).terrain;
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  return {
    t: Date.now(),
    zoom: Math.round(map.getZoom() * 100) / 100,
    pitch: Math.round(map.getPitch()),
    gpuMB: st ? Math.round(st.totalBytes / 1_048_576) : null,
    gpuRatio: st ? Math.round(st.ratio * 100) / 100 : null,
    lidarPoints: w.__gaLidar?.pointsDrawn ?? null,
    deckMarkers: counts ? Object.values(counts).reduce((a, b) => a + (b || 0), 0) : null,
    mapTiles: Object.values(managers).reduce((a, m) => a + tileCount(m), 0),
    terrainTiles: terrain?.tileManager ? tileCount(terrain.tileManager) : null,
    heapMB: heap ? Math.round(heap / 1_048_576) : null,
    latched: qualityLatchEngaged(),
  };
}

const capture = (event: string, props: Record<string, unknown>) => {
  if ((posthog as unknown as { __loaded?: boolean }).__loaded) posthog.capture(event, props);
};

/** Starts the recorder; returns a stop function. */
export function startFlightRecorder(map: MapLibreMap): () => void {
  let store: Storage;
  try {
    store = window.localStorage;
  } catch {
    return () => {};
  }
  const crashed = crashedRing(parseRing(store.getItem(FLIGHT_KEY)), Date.now());
  if (crashed) {
    const last = crashed.at(-1)!;
    capture('godseye_crash', { ...last, samples: crashed, secondsBeforeReload: Math.round((Date.now() - last.t) / 1000) });
    if (navigator.maxTouchPoints > 0) {
      recordLidarCrash(last.lidarPoints);
      recordGpuCrash(last.gpuMB);
    }
  }
  let ring: FlightRing = { clean: false, samples: [] };
  let lastEvent = 0;
  const write = (r: FlightRing) => { try { store.setItem(FLIGHT_KEY, JSON.stringify(r)); } catch { /* quota */ } };
  const tick = () => {
    if (document.visibilityState !== 'visible') return;
    const s = sample(map);
    ring = pushSample(ring, s);
    write(ring);
    if (s.t - lastEvent >= MEMORY_EVENT_MS) { lastEvent = s.t; capture('godseye_memory', { ...s }); }
  };
  const markClean = () => write({ ...ring, clean: true });
  const onVis = () => (document.visibilityState === 'hidden' ? markClean() : tick());
  window.addEventListener('pagehide', markClean);
  document.addEventListener('visibilitychange', onVis);
  tick();
  const timer = window.setInterval(tick, FLIGHT_SAMPLE_MS);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('pagehide', markClean);
    document.removeEventListener('visibilitychange', onVis);
    markClean();
  };
}
