import type { Map as MapLibreMap } from 'maplibre-gl';
import { BRIDGE_DECK_MIN_ZOOM, M_PER_PX_Z16 } from './ga-roads-overlay';

/**
 * Street-zoom pavement markings drawn on the OpenMapTiles road lines, following MUTCD 2009 Part 3
 * (mutcd.fhwa.dot.gov/htm/2009/part3/part3a.htm §3A.05-3A.06, part3b.htm §3B.06): normal lines 4-6 in wide, broken lines
 * 10-ft segments with 30-ft gaps, white for same-direction lanes and right edges, yellow for opposing traffic and the left
 * edge of one-way roadways. OpenMapTiles has no lane count or lane geometry, so lanes per class are estimates matching
 * ROAD_WIDTH_M; markings are drawn symmetrically about the mapped centreline, not where the painted lines really are.
 */
const FT = 0.3048;
export const MARKING_MIN_ZOOM = 16;
export const LINE_W_M = 5 / 12 * FT; // 5 in, mid of MUTCD's 4-6 in
export const DOUBLE_GAP_M = 4 / 12 * FT; // space between the two lines of a double yellow (estimate)
export const DASH = [10 / (LINE_W_M / FT), 30 / (LINE_W_M / FT)];

/** Assumed lanes: `oneway` = lanes in the one direction of a one-way line; `twoWay` = total lanes on a two-way line. */
export const LANES: Record<string, { laneFt: number; oneway: number; twoWay: number }> = {
  motorway: { laneFt: 12, oneway: 3, twoWay: 4 },
  trunk: { laneFt: 12, oneway: 2, twoWay: 4 },
  primary: { laneFt: 12, oneway: 2, twoWay: 4 },
  secondary: { laneFt: 12, oneway: 2, twoWay: 2 },
  tertiary: { laneFt: 11, oneway: 1, twoWay: 2 },
  minor: { laneFt: 10, oneway: 1, twoWay: 2 },
};
export const MARKED_CLASSES = Object.keys(LANES);

export interface MarkingLine { kind: 'edge-right' | 'edge-left' | 'centre' | 'lane'; color: 'white' | 'yellow'; offsetM: number; gapM: number; dashed: boolean }

/**
 * Lines for one class: `offsetM` is MapLibre `line-offset` (positive = right of the drawing direction, which OpenMapTiles keeps
 * in the travel direction for `oneway=1`), `gapM` is `line-gap-width` (a symmetric pair either side of the offset).
 */
export function markingLines(cls: string, oneway: boolean): MarkingLine[] {
  const l = LANES[cls];
  if (!l) return [];
  const lane = l.laneFt * FT;
  const n = oneway ? l.oneway : l.twoWay;
  const half = (n * lane) / 2;
  const out: MarkingLine[] = [];
  if (oneway) {
    out.push({ kind: 'edge-right', color: 'white', offsetM: half, gapM: 0, dashed: false });
    out.push({ kind: 'edge-left', color: 'yellow', offsetM: -half, gapM: 0, dashed: false });
    for (let k = 1; k < n; k++) out.push({ kind: 'lane', color: 'white', offsetM: -half + k * lane, gapM: 0, dashed: true });
  } else {
    out.push({ kind: 'edge-right', color: 'white', offsetM: 0, gapM: 2 * half, dashed: false });
    out.push({ kind: 'centre', color: 'yellow', offsetM: 0, gapM: DOUBLE_GAP_M, dashed: false });
    for (let k = 1; k < n / 2; k++) out.push({ kind: 'lane', color: 'white', offsetM: 0, gapM: 2 * k * lane, dashed: true });
  }
  return out;
}

const COLOR = { white: '#f1f1ec', yellow: '#f2c230' } as const;
const px = (m: number, z: number) => (m / M_PER_PX_Z16) * 2 ** (z - 16);
/** Metres to CSS px at zoom, exponential so the marking keeps its ground size between stops. */
export const metricPx = (m: number, minPx = 0) => ['interpolate', ['exponential', 2], ['zoom'], 16, Math.max(minPx, px(m, 16)), 18, Math.max(minPx, px(m, 18)), 22, Math.max(minPx, px(m, 22))];

export const MARKING_LAYER_PREFIX = 'ga-road-mark-';

/** Unique (class, oneway, line) layer specs; ids are stable so re-adding is a no-op. */
export function markingLayerSpecs(): Array<{ id: string; cls: string; oneway: boolean; line: MarkingLine }> {
  const out: Array<{ id: string; cls: string; oneway: boolean; line: MarkingLine }> = [];
  for (const cls of MARKED_CLASSES) for (const oneway of [true, false]) markingLines(cls, oneway).forEach((line, i) => out.push({ id: `${MARKING_LAYER_PREFIX}${cls}-${oneway ? 'ow' : 'tw'}-${i}`, cls, oneway, line }));
  return out;
}

/** Adds the marking layers above `ga-roads-line`; bridges are skipped at deck zoom (the deck carries the road there). */
export function addRoadMarkings(map: MapLibreMap, source = 'ofm-buildings'): number {
  if (!map.getSource(source)) return 0;
  const before = map.getLayer('ga-traffic-flow-line') ? 'ga-traffic-flow-line' : undefined;
  let added = 0;
  for (const s of markingLayerSpecs()) {
    if (map.getLayer(s.id)) continue;
    const onewayTest = s.oneway ? ['==', ['to-number', ['get', 'oneway'], 0], 1] : ['!=', ['to-number', ['get', 'oneway'], 0], 1];
    map.addLayer(
      {
        id: s.id,
        type: 'line',
        source,
        'source-layer': 'transportation',
        minzoom: MARKING_MIN_ZOOM,
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], s.cls], onewayTest, ['!=', ['to-number', ['get', 'ramp'], 0], 1], ['any', ['<', ['zoom'], BRIDGE_DECK_MIN_ZOOM], ['!=', ['get', 'brunnel'], 'bridge']]] as never,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': COLOR[s.line.color],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], MARKING_MIN_ZOOM, 0, MARKING_MIN_ZOOM + 0.5, 0.9] as never,
          'line-width': metricPx(LINE_W_M, 0.5) as never,
          ...(s.line.gapM ? { 'line-gap-width': metricPx(s.line.gapM) as never } : {}),
          ...(s.line.offsetM ? { 'line-offset': metricPx(s.line.offsetM) as never } : {}),
          ...(s.line.dashed ? { 'line-dasharray': DASH } : {}),
        },
      },
      before,
    );
    added++;
  }
  return added;
}
