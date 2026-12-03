import type { Map as MapLibreMap } from 'maplibre-gl';
import { M_PER_PX_Z16, ROAD_ASPHALT_COLOR } from '../ga-roads-overlay';
import { DASH, DOUBLE_GAP_M, LINE_W_M, MARKING_LAYER_PREFIX } from '../road-markings';
import { SPEC_CLASSES, SPEC_LAYER, SPEC_MIN_ZOOM, SPEC_TILE_ZOOM } from './specs';

export const SPEC_SOURCE = 'ga-road-specs';
export const SPEC_LAYER_PREFIX = 'ga-road-spec-';
const OLD_ROAD_LAYERS = ['ga-roads-casing', 'ga-roads-line'];
const SPEC = ['literal', [...SPEC_CLASSES]];
/** Bumped when tile content changes so browsers and the CDN don't serve older tiles (v2: every road class, not just side streets). */
export const SPEC_TILE_VERSION = 2;
const COLOR = { white: '#f1f1ec', yellow: '#f2c230' } as const;
/** Metres (a number or a feature-property expression) to CSS px, exponential so ground size holds between stops. */
export const geoPx = (m: unknown, minPx = 0) => ['interpolate', ['exponential', 2], ['zoom'], 16, ['max', minPx, ['*', m, 1 / M_PER_PX_Z16]], 22, ['max', minPx, ['*', m, 64 / M_PER_PX_Z16]]];
const g = (k: string) => ['to-number', ['get', k], 0];
const sub = (a: unknown, b: number) => ['max', 0, ['-', a, b]];

interface Spec { id: string; filter: unknown[]; color: string; width: unknown; gap?: unknown; offset?: unknown; dashed?: boolean }
/** Asphalt at the source width, then MUTCD-warranted paint only (`centre`/`edge`/`lane_lines` > 0). */
export function specLayerSpecs(): Spec[] {
  const tw = ['==', g('oneway'), 0], ow = ['==', g('oneway'), 1];
  const line = geoPx(LINE_W_M, 0.5);
  const half = g('half_m'), lane = g('lane_m');
  const out: Spec[] = [
    { id: `${SPEC_LAYER_PREFIX}asphalt`, filter: ['all'], color: '', width: geoPx(g('width_m'), 1) },
    { id: `${SPEC_LAYER_PREFIX}centre`, filter: ['all', tw, ['>', g('centre'), 0]], color: COLOR.yellow, width: line, gap: geoPx(DOUBLE_GAP_M) },
    { id: `${SPEC_LAYER_PREFIX}edge-tw`, filter: ['all', tw, ['>', g('edge'), 0]], color: COLOR.white, width: line, gap: geoPx(sub(g('width_m'), LINE_W_M)) },
    { id: `${SPEC_LAYER_PREFIX}edge-ow-r`, filter: ['all', ow, ['>', g('edge'), 0]], color: COLOR.white, width: line, offset: geoPx(sub(half, LINE_W_M / 2)) },
    { id: `${SPEC_LAYER_PREFIX}edge-ow-l`, filter: ['all', ow, ['>', g('edge'), 0]], color: COLOR.yellow, width: line, offset: ['*', -1, geoPx(sub(half, LINE_W_M / 2))] },
  ];
  for (const k of [1, 2]) out.push({ id: `${SPEC_LAYER_PREFIX}lane-tw-${k}`, filter: ['all', tw, ['>', g('lane_lines'), 0], ['>', g('lanes'), 2 * k]], color: COLOR.white, width: line, gap: geoPx(['*', 2 * k, lane]), dashed: true });
  for (const k of [1, 2, 3]) out.push({ id: `${SPEC_LAYER_PREFIX}lane-ow-${k}`, filter: ['all', ow, ['>', g('lane_lines'), 0], ['>', g('lanes'), k]], color: COLOR.white, width: line, offset: geoPx(['-', ['*', k, lane], half]), dashed: true });
  return out;
}

const specHidden = ['any', ['<', ['zoom'], SPEC_MIN_ZOOM], ['!', ['in', ['get', 'class'], SPEC]]];

/**
 * Adds roads drawn from `/api/ga-road-specs` (z15 tiles, overzoomed to 22) and hands every road class over from the
 * class-estimate overlay at SPEC_MIN_ZOOM. Three tile errors restore the estimate overlay so streets never disappear.
 */
export function addRoadSpecLayers(map: MapLibreMap, popup?: (lngLat: unknown, html: string) => void): number {
  if (map.getSource(SPEC_SOURCE) || typeof location === 'undefined') return 0;
  map.addSource(SPEC_SOURCE, { type: 'vector', tiles: [`${location.origin}/api/ga-road-specs/{z}/{x}/{y}?v=${SPEC_TILE_VERSION}`], minzoom: SPEC_TILE_ZOOM, maxzoom: SPEC_TILE_ZOOM, attribution: 'Road widths: FHWA HPMS (GDOT) · markings per MUTCD 11th Ed.' } as never);
  const before = map.getLayer('ga-traffic-flow-line') ? 'ga-traffic-flow-line' : undefined;
  let added = 0;
  for (const s of specLayerSpecs()) {
    const isAsphalt = s.id.endsWith('asphalt');
    map.addLayer({
      id: s.id, type: 'line', source: SPEC_SOURCE, 'source-layer': SPEC_LAYER, minzoom: SPEC_MIN_ZOOM, filter: s.filter as never,
      layout: { 'line-join': 'round', 'line-cap': isAsphalt ? 'round' : 'butt' },
      paint: {
        'line-color': (isAsphalt ? ['match', ['get', 'class'], ...SPEC_CLASSES.flatMap((c) => [c, ROAD_ASPHALT_COLOR[c]]), ROAD_ASPHALT_COLOR.minor] : s.color) as never,
        'line-opacity': isAsphalt ? 0.95 : 0.9,
        'line-width': s.width as never,
        ...(s.gap ? { 'line-gap-width': s.gap as never } : {}),
        ...(s.offset ? { 'line-offset': s.offset as never } : {}),
        ...(s.dashed ? { 'line-dasharray': DASH } : {}),
      },
    }, before);
    added++;
  }
  const saved = new Map<string, unknown>();
  for (const id of OLD_ROAD_LAYERS) if (map.getLayer(id)) { const f = map.getFilter(id); saved.set(id, f); map.setFilter(id, ['all', f ?? ['all'], specHidden] as never); }
  const oldMarks = map.getLayersOrder().filter((id) => id.startsWith(MARKING_LAYER_PREFIX));
  for (const id of oldMarks) map.setLayoutProperty(id, 'visibility', 'none');
  let errors = 0;
  const onError = (e: { sourceId?: string }) => {
    if (e?.sourceId !== SPEC_SOURCE || ++errors < 3) return;
    map.off('error', onError as never);
    for (const [id, f] of saved) if (map.getLayer(id)) map.setFilter(id, f as never);
    for (const id of oldMarks) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
    for (const s of specLayerSpecs()) if (map.getLayer(s.id)) map.setLayoutProperty(s.id, 'visibility', 'none');
  };
  map.on('error', onError as never);
  if (popup) map.on('click', `${SPEC_LAYER_PREFIX}asphalt`, (e: { lngLat: unknown; features?: Array<{ properties: Record<string, unknown> }> }) => { const p = e.features?.[0]?.properties; if (p) popup(e.lngLat, specPopupHtml(p)); });
  return added;
}

const SRC_LABEL: Record<string, string> = {
  'hpms-sample': 'FHWA HPMS {year} sample-panel section',
  'hpms-inventory': 'FHWA HPMS {year} inventory (GDOT-reported; lane width coded to the nearest foot, not a sample-panel measurement)',
  'hpms-lanes': 'FHWA HPMS {year} lane count; lane width not reported for this section, so the street-type lane width is used',
  estimate: 'Estimate from the street-type lane table — no FHWA HPMS section matched this road',
};
export function specPopupHtml(p: Record<string, unknown>): string {
  const paint = [Number(p.centre) > 0 && 'centre line', Number(p.edge) > 0 && 'edge lines', Number(p.lane_lines) > 0 && 'lane lines'].filter(Boolean).join(', ') || 'none warranted';
  return `<b>${p.width_ft} ft paved travel way</b> (${p.lanes} × ${p.lane_ft} ft lanes${Number(p.oneway) ? ', one-way' : ''})<br>Source: ${(SRC_LABEL[String(p.src)] ?? String(p.src)).replace('{year}', String(p.hpms_year ?? 2025))}<br>MUTCD 11th Ed. markings: ${paint}${Number(p.aadt) >= 0 ? `<br>AADT ${p.aadt}` : ''}`;
}
