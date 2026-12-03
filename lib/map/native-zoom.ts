import type { Map as MapLibreMap } from 'maplibre-gl';
import { PHOTO_COVER_LAYER, photoCoverOpacity } from './ground-fallback';

/**
 * Caps the map zoom at the deepest zoom where the basemap still has real photo pixels, so imagery is never enlarged past one
 * source pixel per CSS pixel. A 256 px raster tile at tile zoom t is drawn 1:1 at map zoom t − 1 (MapLibre's world is 512·2^z).
 */
export const ESRI_TILEMAP = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap';
/** Esri World Imagery publishes LODs 0–23. Levels 16–23 are probed first; open ocean and remote land fall back to 0–15. */
export const ESRI_PROBE_ZOOMS = [16, 17, 18, 19, 20, 21, 22, 23] as const;
export const ESRI_COARSE_PROBE_ZOOMS = Array.from({ length: 16 }, (_, i) => i);
/** God's Eye's Esri sources stop requesting at tile zoom 21 (maxzoom in the BASEMAPS styles); deeper photos are never fetched. */
export const ESRI_SOURCE_MAXZOOM = 21;
/** The NAIP source in the God's Eye styles stops at tile zoom 18. */
export const NAIP_SOURCE_MAXZOOM = 18;
/** USGS Topo's tilemap returns data through level 16 and HTTP 422 above it. */
export const USGS_TOPO_TILE_ZOOM = 16;
/** USDA NAIP mosaic is primarily 0.6 m (USGS NAIP ImageServer description). */
export const NAIP_GROUND_M = 0.6;
/** Used until the first probe answers, or when it fails: Esri tile zoom 18 is the coarsest probed level. */
export const FALLBACK_ESRI_TILE_ZOOM = 18;
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6378137;

export function tileXY(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const x = Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.asinh(Math.tan((clampedLat * Math.PI) / 180)) / Math.PI) / 2) * n)));
  return { x, y };
}

/** Deepest Esri World Imagery tile zoom with a real tile at lon/lat, or null if every probe failed. */
async function deepestTile(lon: number, lat: number, zooms: readonly number[], fetcher: typeof fetch) {
  const results = await Promise.all(
    zooms.map(async (z) => {
      const { x, y } = tileXY(lon, lat, z);
      try {
        const r = await fetcher(`${ESRI_TILEMAP}/${z}/${y}/${x}/1/1`);
        if (!r.ok) return { z, ok: false, has: false };
        const d = (await r.json()) as { data?: number[] };
        return { z, ok: true, has: Array.isArray(d.data) && d.data[0] === 1 };
      } catch {
        return { z, ok: false, has: false };
      }
    }),
  );
  const hits = results.filter((r) => r.has).map((r) => r.z);
  return { anyOk: results.some((r) => r.ok), deepest: hits.length ? Math.max(...hits) : null };
}

export async function esriNativeTileZoom(lon: number, lat: number, fetcher: typeof fetch = fetch): Promise<number | null> {
  const fine = await deepestTile(lon, lat, ESRI_PROBE_ZOOMS, fetcher);
  if (fine.deepest !== null) return fine.deepest;
  const coarse = await deepestTile(lon, lat, ESRI_COARSE_PROBE_ZOOMS, fetcher);
  if (!fine.anyOk && !coarse.anyOk) return null;
  return coarse.deepest ?? 0;
}

/** Closest view the user can zoom to: this many metres across the map's width. */
export const CLOSEST_VIEW_M = 10;
/** MapLibre's hard zoom ceiling. */
export const MAPLIBRE_MAX_ZOOM = 24;

/** Map zoom at which a `widthPx` CSS-pixel-wide map shows `metres` across at latitude `lat` (null for a zero-size map). */
export function zoomForViewWidth(lat: number, widthPx: number, metres = CLOSEST_VIEW_M): number | null {
  return widthPx > 0 ? mapZoomForGroundRes(lat, metres / widthPx) : null;
}

/** Map zoom at which one ground-resolution pixel equals one CSS pixel. */
export function mapZoomForGroundRes(lat: number, metres: number): number {
  return Math.log2((EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (512 * metres));
}

export type CapBasemap = 'satellite' | 'terrain' | 'nasa' | 'naip' | 'topo' | 'demotiles' | 'dark';

export interface CapSpec { flat: number; nativeM: number; sourceMaxTileZoom: number }

const tileGroundM = (lat: number, t: number) => (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** t);

/** Flat-view cap, true photo metres per pixel and deepest fetched tile zoom for a basemap; null for vector basemaps. */
export function capSpec(basemap: string, esriTileZoom: number, lat: number): CapSpec | null {
  const esriT = Math.min(esriTileZoom, ESRI_SOURCE_MAXZOOM);
  switch (basemap) {
    case 'satellite':
    case 'terrain':
    case 'nasa':
      return { flat: esriT - 1, nativeM: tileGroundM(lat, esriT), sourceMaxTileZoom: ESRI_SOURCE_MAXZOOM };
    case 'naip':
      return { flat: Math.min(esriT - 1, mapZoomForGroundRes(lat, NAIP_GROUND_M)), nativeM: NAIP_GROUND_M, sourceMaxTileZoom: NAIP_SOURCE_MAXZOOM };
    case 'topo':
      return { flat: USGS_TOPO_TILE_ZOOM - 1, nativeM: tileGroundM(lat, USGS_TOPO_TILE_ZOOM), sourceMaxTileZoom: USGS_TOPO_TILE_ZOOM };
    default:
      return null;
  }
}

/** Zoom cap for a flat view, or null when the basemap is vector (re-drawn crisp at any zoom). */
export function nativeZoomCap(basemap: string, esriTileZoom: number, lat: number): number | null {
  return capSpec(basemap, esriTileZoom, lat)?.flat ?? null;
}

/**
 * Photo pixels per screen pixel on the nearest (bottom) row at map zoom z. MapLibre draws a 256 px raster source with tiles of
 * zoom round(z + 1), so lowering z by half a level switches to the next coarser tile; this models that rounding.
 */
export function bottomStretch(spec: CapSpec, z: number, fg: number, lat: number): number {
  const t = Math.min(Math.round(z + 1), spec.sourceMaxTileZoom);
  const photoM = Math.max(spec.nativeM, tileGroundM(lat, t));
  const screenM = (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** z) / fg;
  return photoM / screenM;
}

/** Deepest zoom (0.01 steps, up to 2 levels below the flat cap) whose nearest row is not enlarged; else the least-enlarged one. */
export function pitchedCap(spec: CapSpec, fg: number, lat: number): { cap: number; stretch: number } {
  let best = { cap: spec.flat, stretch: bottomStretch(spec, spec.flat, fg, lat) };
  for (let i = 0; i <= 200; i++) {
    const z = spec.flat - i / 100;
    const stretch = bottomStretch(spec, z, fg, lat);
    if (stretch <= 1 + 1e-9) return { cap: z, stretch };
    if (stretch < best.stretch - 1e-9) best = { cap: z, stretch };
  }
  return best;
}

const suspended = new WeakSet<object>();
/** The 32K export renders the same view at more pixels, so it lifts the cap while it runs and reports interpolation itself. */
export function suspendZoomCap(map: object, on: boolean): void {
  if (on) suspended.add(map);
  else suspended.delete(map);
}

/**
 * How much larger the nearest screen row (the bottom edge) is drawn than the map centre in a pitched view: metres per CSS pixel at
 * the centre over metres per CSS pixel at the bottom. Flat views return 1; a 512 px view at pitch 60 measured 1.563.
 */
export function foregroundScale(map: Pick<MapLibreMap, 'unproject' | 'getContainer'>): number {
  try {
    const el = map.getContainer();
    const w = el.clientWidth, h = el.clientHeight;
    if (!(w > 0 && h > 0) || typeof map.unproject !== 'function') return 1;
    const span = Math.max(2, Math.floor(w / 2));
    const mpp = (y: number) => map.unproject([(w - span) / 2, y]).distanceTo(map.unproject([(w + span) / 2, y])) / span;
    const ratio = mpp(h / 2) / mpp(h - 2);
    return Number.isFinite(ratio) && ratio > 1 ? ratio : 1;
  } catch {
    return 1;
  }
}

export interface ZoomCapState { basemap: string; esriTileZoom: number; probed: boolean; cap: number | null; maxZoom: number; foregroundScale: number; nearestRowStretch: number | null }

/** Re-caps maxZoom on every moveend (including pitch changes) and basemap change; MapLibre zooms out itself when the current zoom is above the new cap. */
export function installNativeZoomCap(
  map: MapLibreMap,
  getBasemap: () => string,
  opts: { fetcher?: typeof fetch; uncappedMax?: number; onChange?: (s: ZoomCapState) => void } = {},
): { refresh: () => Promise<void>; dispose: () => void } {
  const uncapped = opts.uncappedMax ?? 22;
  const cache = new Map<string, number>();
  let last = FALLBACK_ESRI_TILE_ZOOM;
  let seq = 0;
  let disposed = false;
  const apply = (esriTileZoom: number, probed: boolean) => {
    if (suspended.has(map)) return;
    const basemap = getBasemap();
    const { lat } = map.getCenter();
    const spec = capSpec(basemap, esriTileZoom, lat);
    const fg = spec === null ? 1 : foregroundScale(map);
    const fit = spec === null ? null : pitchedCap(spec, fg, lat);
    const cap = fit?.cap ?? null;
    // Zoom reaches CLOSEST_VIEW_M across the screen; past the photo's real detail (`cap`) the photo cover hides the photo instead
    // of letting it be enlarged, so only drawn roads, vehicles and buildings show.
    let width = 0;
    try { width = map.getContainer().clientWidth ?? 0; } catch {}
    const closest = zoomForViewWidth(lat, width);
    const maxZoom = Math.min(MAPLIBRE_MAX_ZOOM, closest ?? uncapped);
    map.setMaxZoom(maxZoom);
    try { if (map.getLayer?.(PHOTO_COVER_LAYER)) map.setPaintProperty(PHOTO_COVER_LAYER, 'background-opacity', photoCoverOpacity(cap) as never); } catch {}
    const state: ZoomCapState = { basemap, esriTileZoom, probed, cap, maxZoom, foregroundScale: fg, nearestRowStretch: fit?.stretch ?? null };
    try { map.getContainer().dataset.zoomCap = JSON.stringify(state); } catch {}
    opts.onChange?.(state);
  };
  const refresh = async () => {
    const id = ++seq;
    const { lng, lat } = map.getCenter();
    const { x, y } = tileXY(lng, lat, 14);
    const key = `${x}/${y}`;
    let z = cache.get(key);
    let probed = z !== undefined;
    if (z === undefined) {
      apply(last, false);
      const found = await esriNativeTileZoom(lng, lat, opts.fetcher);
      if (disposed || id !== seq) return;
      if (found !== null) { cache.set(key, found); z = found; probed = true; } else z = last;
    }
    last = z;
    apply(z, probed);
  };
  const onMoveEnd = () => { void refresh(); };
  map.on('moveend', onMoveEnd);
  void refresh();
  return { refresh, dispose: () => { disposed = true; map.off('moveend', onMoveEnd); } };
}
