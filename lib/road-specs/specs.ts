import { ROAD_CLASSES, ROAD_LANES } from '../ga-roads-overlay';
/**
 * Side-street dimensions from source records, in US customary units.
 *
 * Geometry: OpenMapTiles `transportation` (OpenStreetMap) lines, the same lines God's Eye already draws.
 * Dimensions: FHWA HPMS 2025 Georgia sections (geo.dot.gov), matched to each OSM segment by distance and bearing.
 * HPMS codes Lane_Width to the nearest whole foot and only requires it on Sample Panel sections (HPMS Field Manual,
 * Item 34, fhwa.dot.gov/policyinformation/hpms/fieldmanual/page05.cfm); Georgia's local sections carry no sample_id, so
 * their lane widths are agency-reported inventory values, not sample-panel measurements, and are labelled that way.
 * Markings: MUTCD 11th Edition (Dec 2023) warrants, using the matched section's lanes, width and AADT:
 *  - 3B.02: centre lines shall be placed on paved undivided two-way urban arterials/collectors with a traveled way of
 *    20 ft or more and AADT >= 6,000, and on undivided two-way roads with 3 or more lanes; should at AADT >= 4,000
 *    (urban) or rural arterials/collectors >= 18 ft and AADT >= 3,000.
 *  - 3B.06: lane lines should be used where 2 or more adjacent lanes run in the same direction.
 *  - 3B.10: edge lines shall be placed on freeways, expressways and rural arterials >= 20 ft with AADT >= 6,000.
 *  - 3A.04: normal line 4-6 in (5 in drawn, as in road-markings.ts), broken line 10 ft segments with 30 ft gaps.
 * Where no section matches, the class estimate is kept and labelled `estimate`, with no warranted paint.
 */

export const FT = 0.3048;
export const IN = FT / 12;
export const HPMS_GA_LAYER = 'https://geo.dot.gov/server/rest/services/Hosted/HPMS_FULL_GA_2025/FeatureServer/0';
export const HPMS_DATA_YEAR = 2025;
/** FHWA's public-domain national Full Join (2024 data, generated 2025-11-10) on ArcGIS Online; used only when the 2025 Georgia layer fails. */
export const HPMS_NATIONAL_LAYER = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/HPMS_National_Current/FeatureServer/0';
export interface HpmsSource { layer: string; year: number; where: string }
/** Tried in order; the first that answers with features wins. */
export const HPMS_SOURCES: readonly HpmsSource[] = [
  { layer: HPMS_GA_LAYER, year: HPMS_DATA_YEAR, where: 'facility_type IN (1,2)' },
  { layer: HPMS_NATIONAL_LAYER, year: 2024, where: 'STATE_ID=13 AND FACILITY_TYPE IN (1,2)' },
];
export const SPEC_TILE_ZOOM = 15;
export const SPEC_MIN_ZOOM = 16;
export const SPEC_LAYER = 'road_specs';
/** OpenMapTiles classes treated as side streets. */
/** Every OpenMapTiles road class drawn from spec tiles at street zoom (the same classes as the estimate overlay). */
export const SPEC_CLASSES = ROAD_CLASSES;
/** Classes whose estimates keep the estimate overlay's MUTCD markings; local and service streets have none warranted. */
const MARKED_ESTIMATE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
export const MATCH_MAX_M = 8;
export const MATCH_MAX_BEARING_DEG = 25;

export interface HpmsAttrs {
  f_system: number | null;
  facility_type: number | null;
  through_lanes: number | null;
  lane_width: number | null;
  aadt: number | null;
  urban_id: number | null;
  sample_id: string | number | null;
  route_id?: string | null;
}
export interface HpmsLine { attrs: HpmsAttrs; coords: [number, number][] }

export type SpecSource = 'hpms-sample' | 'hpms-inventory' | 'hpms-lanes' | 'estimate';
export interface RoadSpec {
  source: SpecSource;
  lanes: number;
  laneFt: number;
  widthFt: number;
  widthM: number;
  fSystem: number | null;
  aadt: number | null;
  oneway: boolean;
  /** MUTCD-warranted paint (1 shall, 0.5 should, 0 none). */
  centre: number;
  edge: number;
  laneLines: number;
}

/** HPMS Urban_Id: 99999 = rural, 99998 = small urban (still urban), any other code = an urbanized area. */
const isUrban = (a: HpmsAttrs) => a.urban_id != null && a.urban_id !== 99999;

/** MUTCD 3B.02 centre-line warrant: 1 = shall, 0.5 = should, 0 = not warranted. */
export function centreWarrant(fSystem: number | null, twoWay: boolean, lanes: number, widthFt: number, aadt: number | null, urban: boolean): number {
  if (!twoWay) return 0;
  if (lanes >= 3) return 1;
  const artColl = fSystem != null && fSystem >= 1 && fSystem <= 6;
  if (!artColl || aadt == null) return 0;
  if (urban && widthFt >= 20 && aadt >= 6000) return 1;
  if (urban && widthFt >= 20 && aadt >= 4000) return 0.5;
  if (!urban && widthFt >= 18 && aadt >= 3000) return 0.5;
  return 0;
}

/** MUTCD 3B.10 edge-line warrant (shall) for freeways/expressways (F_System 1-2) and rural arterials >= 20 ft, AADT >= 6,000. */
export function edgeWarrant(fSystem: number | null, widthFt: number, aadt: number | null, urban: boolean): number {
  if (fSystem === 1 || fSystem === 2) return 1;
  if (!urban && fSystem === 3 && widthFt >= 20 && (aadt ?? 0) >= 6000) return 1;
  return 0;
}

/**
 * HPMS Through_Lanes on a two-way (Facility_Type 2) section counts both directions. OSM maps a divided road as two one-way
 * carriageways, so each carriageway gets half; an odd total can't be split from the record and fails closed (null, so the
 * caller labels an estimate). A one-way (Facility_Type 1) section stays one-way even where OSM lacks the tag.
 */
export function specFromHpms(a: HpmsAttrs, osmOneway: boolean): RoadSpec | null {
  if (a.through_lanes == null || a.lane_width == null || a.through_lanes <= 0 || a.lane_width <= 0) return null;
  const carriageway = osmOneway && a.facility_type === 2;
  if (carriageway && a.through_lanes % 2 !== 0) return null;
  const oneway = carriageway || a.facility_type === 1 || (a.facility_type !== 2 && osmOneway);
  const lanes = carriageway ? a.through_lanes / 2 : a.through_lanes;
  const laneFt = a.lane_width;
  const widthFt = lanes * laneFt;
  const urban = isUrban(a);
  const sameDir = oneway ? lanes : lanes / 2;
  return {
    source: a.sample_id != null && a.sample_id !== '' ? 'hpms-sample' : 'hpms-inventory',
    lanes, laneFt, widthFt, widthM: widthFt * FT, fSystem: a.f_system, aadt: a.aadt, oneway,
    centre: centreWarrant(a.f_system, !oneway, lanes, widthFt, a.aadt, urban),
    edge: edgeWarrant(a.f_system, widthFt, a.aadt, urban),
    laneLines: sameDir >= 2 ? 0.5 : 0,
  };
}

/** FHWA lane count with the class lane width, for sections whose Lane_Width is not reported (a sample-panel item). */
export function specFromHpmsLanes(a: HpmsAttrs, osmOneway: boolean, cls: string): RoadSpec | null {
  if (a.through_lanes == null || a.through_lanes <= 0 || a.through_lanes > 12) return null;
  const spec = specFromHpms({ ...a, lane_width: (ROAD_LANES[cls] ?? ROAD_LANES.minor).laneFt, sample_id: null }, osmOneway);
  return spec && { ...spec, source: 'hpms-lanes' };
}

/** Class estimate from the overlay's lane table; ramps are one lane of their class and carry no markings. */
export function estimateSpec(cls: string, oneway: boolean, ramp = false): RoadSpec {
  const l = ROAD_LANES[cls] ?? ROAD_LANES.minor;
  const lanes = ramp ? 1 : oneway ? l.oneway : l.twoWay;
  const widthFt = lanes * l.laneFt;
  const marked = !ramp && MARKED_ESTIMATE.has(cls);
  const sameDir = oneway ? lanes : lanes / 2;
  return { source: 'estimate', lanes, laneFt: l.laneFt, widthFt, widthM: widthFt * FT, fSystem: null, aadt: null, oneway, centre: marked && !oneway ? 1 : 0, edge: marked ? 1 : 0, laneLines: marked && sameDir >= 2 ? 1 : 0 };
}

type P = [number, number];
const toXY = (lat0: number) => { const kx = Math.cos((lat0 * Math.PI) / 180) * 111_320, ky = 110_540; return (p: P): P => [p[0] * kx, p[1] * ky]; };
function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
const bearing = (a: P, b: P) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
/** Undirected bearing difference in [0, 90]. */
export function bearingDiff(a: number, b: number): number { const d = Math.abs(((a - b) % 180) + 180) % 180; return Math.min(d, 180 - d); }

interface HSeg { a: P; b: P; brg: number; line: number; minX: number; maxX: number; minY: number; maxY: number }

/** Index of the HPMS line that best matches each OSM segment (`-1` = none), gated by MATCH_MAX_M and MATCH_MAX_BEARING_DEG. */
export function matchSegments(osm: P[], hpms: HpmsLine[], lat0: number): number[] {
  const xy = toXY(lat0);
  const segs: HSeg[] = [];
  hpms.forEach((h, li) => {
    const c = h.coords.map(xy);
    for (let k = 1; k < c.length; k++) {
      const a = c[k - 1], b = c[k];
      segs.push({ a, b, brg: bearing(a, b), line: li, minX: Math.min(a[0], b[0]) - MATCH_MAX_M, maxX: Math.max(a[0], b[0]) + MATCH_MAX_M, minY: Math.min(a[1], b[1]) - MATCH_MAX_M, maxY: Math.max(a[1], b[1]) + MATCH_MAX_M });
    }
  });
  const o = osm.map(xy);
  const out: number[] = [];
  for (let k = 1; k < o.length; k++) {
    const a = o[k - 1], b = o[k];
    const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const brg = bearing(a, b);
    let best = -1, bestD = Infinity;
    for (const s of segs) {
      if (mid[0] < s.minX || mid[0] > s.maxX || mid[1] < s.minY || mid[1] > s.maxY) continue;
      if (bearingDiff(brg, s.brg) > MATCH_MAX_BEARING_DEG) continue;
      const d = segDist(mid, s.a, s.b);
      if (d <= MATCH_MAX_M && d < bestD) { bestD = d; best = s.line; }
    }
    out.push(best);
  }
  return out;
}

/** Splits an OSM line into runs of consecutive segments that share the same match. */
export function runs(coords: P[], match: number[]): Array<{ coords: P[]; line: number }> {
  const out: Array<{ coords: P[]; line: number }> = [];
  for (let k = 0; k < match.length; k++) {
    const last = out[out.length - 1];
    if (last && last.line === match[k]) last.coords.push(coords[k + 1]);
    else out.push({ coords: [coords[k], coords[k + 1]], line: match[k] });
  }
  return out;
}

/** Feature properties written into the tile; widths in both feet (display) and metres (rendering). */
export function specProps(cls: string, s: RoadSpec): Record<string, string | number> {
  return {
    class: cls, src: s.source, lanes: s.lanes, lane_ft: s.laneFt, width_ft: s.widthFt, width_m: +s.widthM.toFixed(3),
    half_m: +(s.widthM / 2).toFixed(3), lane_m: +(s.laneFt * FT).toFixed(3), oneway: s.oneway ? 1 : 0,
    f_system: s.fSystem ?? 0, aadt: s.aadt ?? -1, centre: s.centre, edge: s.edge, lane_lines: s.laneLines,
  };
}

export function hpmsQueryUrl(w: number, s: number, e: number, n: number, src: HpmsSource = HPMS_SOURCES[0]): string {
  const q = new URLSearchParams({
    where: src.where, geometry: `${w},${s},${e},${n}`, geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: 'route_id,f_system,facility_type,through_lanes,lane_width,aadt,urban_id,sample_id',
    returnGeometry: 'true', resultRecordCount: '2000', f: 'geojson',
  });
  return `${src.layer}/query?${q}`;
}
