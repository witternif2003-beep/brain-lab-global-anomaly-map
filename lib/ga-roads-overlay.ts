import type { Map as MapLibreMap } from 'maplibre-gl';

/** OpenMapTiles `transportation` roads from the OpenFreeMap source, drawn above the LiDAR points so roads stay visible. */
const SOURCE = 'ofm-buildings';
export const GA_ROAD_LAYERS = ['ga-roads-casing', 'ga-roads-line'] as const;

const FT = 0.3048;
/**
 * Travel-lane counts and widths (ft) per OpenMapTiles class: `oneway` = lanes on a one-way line (one carriageway of a
 * divided road), `twoWay` = total lanes on a two-way line. OpenMapTiles has no lane count, so these are class estimates;
 * the lane markings (lib/road-markings.ts) use the same table so the asphalt ends exactly at the edge lines.
 */
export const ROAD_LANES: Record<string, { laneFt: number; oneway: number; twoWay: number }> = {
  motorway: { laneFt: 12, oneway: 3, twoWay: 4 },
  trunk: { laneFt: 12, oneway: 2, twoWay: 4 },
  primary: { laneFt: 12, oneway: 2, twoWay: 4 },
  secondary: { laneFt: 12, oneway: 2, twoWay: 2 },
  tertiary: { laneFt: 11, oneway: 1, twoWay: 2 },
  minor: { laneFt: 10, oneway: 1, twoWay: 2 },
  service: { laneFt: 12, oneway: 1, twoWay: 1 },
};
/** Travel-way width in metres, lanes only (no shoulders, curbs or casing), for a one-way or two-way line of a class. */
export const roadWidthM = (cls: string, oneway: boolean): number => { const l = ROAD_LANES[cls] ?? ROAD_LANES.minor; return (oneway ? l.oneway : l.twoWay) * l.laneFt * FT; };
/** Typical line width per class: motorway/trunk are mapped as one line per carriageway, the rest as two-way lines. */
export const ROAD_WIDTH_M: Record<string, number> = Object.fromEntries(Object.keys(ROAD_LANES).map((c) => [c, roadWidthM(c, c === 'motorway' || c === 'trunk')]));
/** Ground metres per CSS pixel at zoom 16 for MapLibre's 512 px tiles, at Georgia's mid-latitude (32.7°N). */
export const M_PER_PX_Z16 = (40_075_016.686 * Math.cos((32.7 * Math.PI) / 180)) / (512 * 2 ** 16);
export const roadPxAt = (cls: string, zoom: number, oneway = cls === 'motorway' || cls === 'trunk') => (roadWidthM(cls, oneway) / M_PER_PX_Z16) * 2 ** (zoom - 16);
const ONEWAY = ['==', ['to-number', ['get', 'oneway'], 0], 1];
/** Ramps (OpenMapTiles `ramp=1`, OSM *_link) carry no lane markings and are drawn one lane of their class wide, so their asphalt doesn't spread past the main road's edge line. */
export const rampPxAt = (cls: string, zoom: number) => (((ROAD_LANES[cls] ?? ROAD_LANES.minor).laneFt * FT) / M_PER_PX_Z16) * 2 ** (zoom - 16);
const RAMP = ['==', ['to-number', ['get', 'ramp'], 0], 1];
const metric = (z: number) => ['match', ['get', 'class'], ...Object.keys(ROAD_LANES).flatMap((c) => [c, ['case', RAMP, rampPxAt(c, z), ONEWAY, roadPxAt(c, z, true), roadPxAt(c, z, false)]]), ['case', ONEWAY, roadPxAt('minor', z, true), roadPxAt('minor', z, false)]];
/** Thin pixel lines at statewide zooms, then the true travel-way width from z14 (exponential base 2 keeps it metre-exact). */
const width = (k: number) => ['interpolate', ['exponential', 2], ['zoom'], 8, ['match', ['get', 'class'], ['motorway', 'trunk'], 1.2 * k, 'primary', 0.8 * k, 0.3 * k], 14, metric(14), 22, metric(22)] as never;
/** The dark outline only helps at statewide zooms; it fades out by this zoom so nothing is drawn outside the travel way. */
export const CASING_MAX_ZOOM = 14;
export const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'] as const;
/** From this zoom OSM road bridges are drawn as 3D decks (lib/traffic-overlay.ts), so the draped line skips them instead of sagging into the valley under the span. */
export const BRIDGE_DECK_MIN_ZOOM = 13;
export const ROAD_LINE_COLOR: Record<string, string> = { motorway: '#cbd5e1', trunk: '#cbd5e1', primary: '#7ff7f2', secondary: '#e2e8f0', tertiary: '#e2e8f0', minor: '#94a3b8', service: '#94a3b8' };

/** Street-zoom (16+) pavement colours: weathered asphalt, darker on high-volume classes (styling estimate, not measured). */
export const ROAD_ASPHALT_COLOR: Record<string, string> = { motorway: '#3b3e43', trunk: '#3b3e43', primary: '#414449', secondary: '#45484d', tertiary: '#494c51', minor: '#4d5055', service: '#55585c' };
export const ASPHALT_FROM_ZOOM = 15;
export const ASPHALT_FULL_ZOOM = 16;
const classMatch = (colors: Record<string, string>, fallback: string) => ['match', ['get', 'class'], ...Object.entries(colors).flat(), fallback];

/** Tunnels run underground, so from street zoom they are not drawn over the ground, buildings or the road above them. */
export const NOT_TUNNEL_AT_STREET = ['any', ['<', ['zoom'], ASPHALT_FULL_ZOOM], ['!=', ['get', 'brunnel'], 'tunnel']];

export function addGaRoadOverlay(map: MapLibreMap): void {
  if (!map.getSource(SOURCE)) return;
  const filter = ['all', ['==', ['geometry-type'], 'LineString'], ['in', ['get', 'class'], ['literal', ROAD_CLASSES]], ['any', ['<', ['zoom'], BRIDGE_DECK_MIN_ZOOM], ['!=', ['get', 'brunnel'], 'bridge']], NOT_TUNNEL_AT_STREET] as never;
  if (!map.getLayer('ga-roads-casing')) {
    map.addLayer({ id: 'ga-roads-casing', type: 'line', source: SOURCE, 'source-layer': 'transportation', minzoom: 8, maxzoom: CASING_MAX_ZOOM, filter, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#0b0e14', 'line-opacity': ['interpolate', ['linear'], ['zoom'], CASING_MAX_ZOOM - 1, 0.55, CASING_MAX_ZOOM, 0] as never, 'line-width': width(1.6) } });
  }
  if (!map.getLayer('ga-roads-line')) {
    map.addLayer({
      id: 'ga-roads-line',
      type: 'line',
      source: SOURCE,
      'source-layer': 'transportation',
      minzoom: 8,
      filter,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['interpolate', ['linear'], ['zoom'], ASPHALT_FROM_ZOOM, classMatch(ROAD_LINE_COLOR, '#94a3b8'), ASPHALT_FULL_ZOOM, classMatch(ROAD_ASPHALT_COLOR, '#4d5055')] as never,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 14, 0.75, ASPHALT_FULL_ZOOM, 0.95] as never,
        'line-width': width(1),
      },
    });
  }
}

/** Re-stacks the road overlay above layers added later (e.g. LiDAR re-added after a WebGL context restore). */
export function raiseGaRoadOverlay(map: MapLibreMap): void {
  const marks = map.getLayersOrder().filter((id) => id.startsWith('ga-road-mark-'));
  const specs = map.getLayersOrder().filter((id) => id.startsWith('ga-road-spec-'));
  for (const id of [...GA_ROAD_LAYERS, ...specs, ...marks, 'ga-traffic-flow-line', 'ga-traffic-flow-ground-line']) if (map.getLayer(id)) map.moveLayer(id);
}
