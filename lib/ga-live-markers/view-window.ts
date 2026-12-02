import type { LiveLayer, LiveMarker } from './parse';

/**
 * Phone crash budget for the dense static layers. On the live site (iPhone-sized Chromium, 2 Dec 2026) these five layers held
 * 72,605 of the 95,734 markers loaded statewide (equipment 25,715 · opencellid 17,877 · signals 13,806 · alpr 10,141 · towers 5,066),
 * and page memory rose from 178 MB to 263 MB as they arrived. Every phone crash report (PostHog `godseye_crash`, 30 Nov–2 Dec,
 * n = 57 with counts) had 95,000–96,600 markers loaded. On touch devices these layers load only the view, from zoom 12, capped.
 */
export const VIEW_WINDOW_LAYERS: readonly LiveLayer[] = ['equipment', 'opencellid', 'signals', 'alpr', 'towers'];
export const VIEW_WINDOW_MIN_ZOOM = 12;
/** Per layer, nearest the view centre first. */
export const VIEW_WINDOW_MAX_MARKERS = 4000;
/** Largest `limit` the API accepts with a bbox. */
export const VIEW_WINDOW_API_MAX = 20000;
const GRID_DEG = 0.05;

export interface Bbox { west: number; south: number; east: number; north: number }

export function parseBbox(s: string | null): Bbox | null {
  if (!s) return null;
  const n = s.split(',').map((v) => (v.trim() === '' ? NaN : Number(v)));
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  const [west, south, east, north] = n;
  if (west >= east || south >= north || west < -180 || east > 180 || south < -90 || north > 90) return null;
  return { west, south, east, north };
}

export function parseLimit(s: string | null): number {
  const n = Math.floor(Number(s));
  return Number.isFinite(n) && n > 0 ? Math.min(n, VIEW_WINDOW_API_MAX) : VIEW_WINDOW_MAX_MARKERS;
}

const snap = (v: number, up: boolean) => Math.round((up ? Math.ceil(v / GRID_DEG) : Math.floor(v / GRID_DEG)) * GRID_DEG * 100) / 100;

/** The view padded by one view span on each side (as the street-zoom marker cull), snapped outward to a 0.05° grid so phones share CDN-cached windows. */
export function viewWindow(b: Bbox): Bbox {
  const w = b.east - b.west;
  const h = b.north - b.south;
  return { west: snap(b.west - w, false), south: snap(b.south - h, false), east: snap(b.east + w, true), north: snap(b.north + h, true) };
}

export const covers = (outer: Bbox, inner: Bbox): boolean =>
  inner.west >= outer.west && inner.east <= outer.east && inner.south >= outer.south && inner.north <= outer.north;

export const bboxParam = (b: Bbox): string => [b.west, b.south, b.east, b.north].join(',');

/** Markers inside `b`, nearest its centre first, at most `limit`. */
export function windowMarkers(markers: readonly LiveMarker[], b: Bbox, limit: number): { markers: LiveMarker[]; inWindow: number } {
  const cx = (b.west + b.east) / 2;
  const cy = (b.south + b.north) / 2;
  const k = Math.cos((cy * Math.PI) / 180);
  const d2 = (m: LiveMarker) => ((m.lon - cx) * k) ** 2 + (m.lat - cy) ** 2;
  const inside = markers.filter((m) => m.lon >= b.west && m.lon <= b.east && m.lat >= b.south && m.lat <= b.north);
  inside.sort((a, c) => d2(a) - d2(c));
  return { markers: inside.slice(0, Math.max(0, limit)), inWindow: inside.length };
}
