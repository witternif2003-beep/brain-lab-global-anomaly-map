import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import geojsonvt from 'geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { SPEC_CLASSES, SPEC_LAYER, SPEC_TILE_ZOOM, estimateSpec, HPMS_SOURCES, hpmsQueryUrl, matchSegments, runs, specFromHpms, specFromHpmsLanes, specProps, type HpmsAttrs, type HpmsLine } from './specs';

type P = [number, number];
export interface OsmLine { cls: string; oneway: boolean; ramp?: boolean; coords: P[] }
export interface SpecFeature { type: 'Feature'; properties: Record<string, string | number>; geometry: { type: 'LineString'; coordinates: P[] } }
export interface SpecStats { osmSegments: number; matchedSegments: number; hpms: 'ok' | 'unavailable'; hpmsSections: number; hpmsYear: number | null }

export const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
const SPEC = new Set<string>(SPEC_CLASSES);

export function tileBounds(z: number, x: number, y: number): { w: number; s: number; e: number; n: number } {
  const n2 = 2 ** z;
  const lat = (t: number) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n2)));
  return { w: (x / n2) * 360 - 180, e: ((x + 1) / n2) * 360 - 180, n: lat(y), s: lat(y + 1) };
}

/** Liang-Barsky clip of a polyline to a lon/lat box; returns the inside pieces. */
export function clipLine(coords: P[], b: { w: number; s: number; e: number; n: number }): P[][] {
  const out: P[][] = [];
  let cur: P[] = [];
  const flush = () => { if (cur.length > 1) out.push(cur); cur = []; };
  for (let k = 1; k < coords.length; k++) {
    const [x0, y0] = coords[k - 1], [x1, y1] = coords[k];
    const dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, x0 - b.w], [dx, b.e - x0], [-dy, y0 - b.s], [dy, b.n - y0]] as const) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { flush(); continue; }
    const a: P = [x0 + t0 * dx, y0 + t0 * dy], c: P = [x0 + t1 * dx, y0 + t1 * dy];
    if (!cur.length) cur.push(a);
    cur.push(c);
    if (t1 < 1) flush();
  }
  flush();
  return out;
}

/** Road features with source dimensions (ramps are never matched: HPMS ramps are Facility_Type 4, excluded by the query): each OSM line is split where its matched HPMS section changes. */
export function buildSpecFeatures(osm: OsmLine[], hpms: HpmsLine[], lat0: number, hpmsYear: number | null = null): { features: SpecFeature[]; matched: number; segments: number } {
  const features: SpecFeature[] = [];
  let matched = 0, segments = 0;
  for (const l of osm) {
    const m = matchSegments(l.coords, l.ramp ? [] : hpms, lat0);
    segments += m.length;
    for (const r of runs(l.coords, m)) {
      const a = r.line >= 0 ? hpms[r.line].attrs : null;
      const spec = (a && (specFromHpms(a, l.oneway) || specFromHpmsLanes(a, l.oneway, l.cls))) || estimateSpec(l.cls, l.oneway, l.ramp);
      if (spec.source !== 'estimate') matched += r.coords.length - 1;
      const props = specProps(l.cls, spec);
      if (spec.source !== 'estimate' && hpmsYear != null) props.hpms_year = hpmsYear;
      features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: r.coords } });
    }
  }
  return { features, matched, segments };
}

export function encodeSpecTile(features: SpecFeature[], z: number, x: number, y: number): Uint8Array {
  const idx = new (geojsonvt as unknown as new (d: unknown, o: unknown) => { getTile(z: number, x: number, y: number): unknown })({ type: 'FeatureCollection', features } as never, { maxZoom: z, indexMaxZoom: z, buffer: 64, tolerance: 1 });
  const tile = idx.getTile(z, x, y);
  return fromGeojsonVt({ [SPEC_LAYER]: tile ?? { features: [] } } as never, { version: 2, extent: 4096 });
}

let ofmTemplate: { url: string; at: number } | null = null;
async function ofmTileUrl(fetcher: typeof fetch): Promise<string> {
  if (ofmTemplate && Date.now() - ofmTemplate.at < 3_600_000) return ofmTemplate.url;
  const tj = (await (await fetcher(OFM_TILEJSON)).json()) as { tiles: string[] };
  ofmTemplate = { url: tj.tiles[0], at: Date.now() };
  return ofmTemplate.url;
}

/** OSM roads from the parent z14 OpenFreeMap tile, clipped to the z15 tile; bridge decks and tunnels excluded as in the road overlay at street zoom. */
export async function fetchOsmSideStreets(x: number, y: number, fetcher: typeof fetch = fetch): Promise<OsmLine[]> {
  const px = x >> 1, py = y >> 1;
  const url = (await ofmTileUrl(fetcher)).replace('{z}', '14').replace('{x}', String(px)).replace('{y}', String(py));
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`openfreemap ${res.status}`);
  const vt = new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer())));
  const layer = vt.layers.transportation;
  const b = tileBounds(SPEC_TILE_ZOOM, x, y);
  const out: OsmLine[] = [];
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i);
    const cls = String(f.properties.class ?? '');
    if (!SPEC.has(cls) || f.properties.brunnel === 'bridge' || f.properties.brunnel === 'tunnel') continue;
    const g = f.toGeoJSON(px, py, 14).geometry as { type: string; coordinates: unknown };
    const lines = g.type === 'LineString' ? [g.coordinates as P[]] : g.type === 'MultiLineString' ? (g.coordinates as P[][]) : [];
    const oneway = Number(f.properties.oneway ?? 0) === 1;
    const ramp = Number(f.properties.ramp ?? 0) === 1;
    for (const l of lines) for (const c of clipLine(l, b)) out.push({ cls, oneway, ramp, coords: c });
  }
  return out;
}

/** HPMS sections for the tile from the first source that answers; ArcGIS reports outages as HTTP 200 with an `error` body. */
export async function fetchHpms(x: number, y: number, fetcher: typeof fetch = fetch): Promise<{ lines: HpmsLine[]; year: number }> {
  const b = tileBounds(SPEC_TILE_ZOOM, x, y);
  const pad = 0.0002;
  let last: unknown = null;
  for (const src of HPMS_SOURCES) {
    try {
      const res = await fetcher(hpmsQueryUrl(b.w - pad, b.s - pad, b.e + pad, b.n + pad, src));
      if (!res.ok) throw new Error(`hpms ${res.status}`);
      const fc = (await res.json()) as { error?: { message?: string }; features?: Array<{ properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null }> };
      if (fc.error || !Array.isArray(fc.features)) throw new Error(`hpms ${src.year}: ${fc.error?.message ?? 'no features array'}`);
      const out: HpmsLine[] = [];
      for (const f of fc.features) {
        const g = f.geometry;
        if (!g) continue;
        const attrs = Object.fromEntries(Object.entries(f.properties ?? {}).map(([k, v]) => [k.toLowerCase(), v])) as unknown as HpmsAttrs;
        const lines = g.type === 'LineString' ? [g.coordinates as P[]] : g.type === 'MultiLineString' ? (g.coordinates as P[][]) : [];
        for (const l of lines) out.push({ attrs, coords: l });
      }
      return { lines: out, year: src.year };
    } catch (e) { last = e; }
  }
  throw last ?? new Error('hpms: no source');
}

export async function buildSpecTile(x: number, y: number, fetcher: typeof fetch = fetch): Promise<{ pbf: Uint8Array; stats: SpecStats }> {
  const [osm, hpms] = await Promise.all([fetchOsmSideStreets(x, y, fetcher), fetchHpms(x, y, fetcher).catch(() => null)]);
  const b = tileBounds(SPEC_TILE_ZOOM, x, y);
  const { features, matched, segments } = buildSpecFeatures(osm, hpms?.lines ?? [], (b.n + b.s) / 2, hpms?.year ?? null);
  return { pbf: encodeSpecTile(features, SPEC_TILE_ZOOM, x, y), stats: { osmSegments: segments, matchedSegments: matched, hpms: hpms ? 'ok' : 'unavailable', hpmsSections: hpms?.lines.length ?? 0, hpmsYear: hpms?.year ?? null } };
}
