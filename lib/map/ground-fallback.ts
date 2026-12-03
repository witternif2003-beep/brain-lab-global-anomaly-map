import type { Map as MapLibreMap } from 'maplibre-gl';

/**
 * The God's Eye map canvas is transparent so the star canvas shows around the globe. At street zoom that also meant any
 * imagery tile not yet drawn showed stars "through" the ground. This background layer, drawn first (and so into the
 * terrain drapes, MapLibre 6.13 LAYERS_TO_TEXTURES), fills undrawn imagery with a neutral soil/vegetation tone from zoom 10.
 * It sits below every basemap layer, so loaded imagery always covers it.
 */
export const GROUND_FALLBACK_LAYER = 'ga-ground-fallback';
/** Dry-soil tone kept well lighter than every asphalt colour (ROAD_ASPHALT_COLOR), so an unloaded photo never reads as extra road. */
export const GROUND_FALLBACK_COLOR = '#9a8f6a';
export const GROUND_FALLBACK_ZOOMS = [9, 10] as const;

export function addGroundFallback(map: MapLibreMap): boolean {
  if (map.getLayer(GROUND_FALLBACK_LAYER)) return false;
  const first = map.getLayersOrder()[0];
  map.addLayer(
    {
      id: GROUND_FALLBACK_LAYER,
      type: 'background',
      minzoom: GROUND_FALLBACK_ZOOMS[0],
      paint: { 'background-color': GROUND_FALLBACK_COLOR, 'background-opacity': ['interpolate', ['linear'], ['zoom'], GROUND_FALLBACK_ZOOMS[0], 0, GROUND_FALLBACK_ZOOMS[1], 1] as never },
    },
    first,
  );
  return true;
}

/**
 * Fail-safe imagery: a second copy of the satellite source capped at a low zoom, drawn under the sharp layer. When a sharp
 * tile is missing (fast pan, slow network, tile evicted) the map shows this coarse photo instead of the flat fallback colour.
 * A low maxzoom keeps it to a few dozen tiles per view, so its cost on phones is small and fixed.
 */
export const IMAGERY_UNDERLAY_LAYER = 'ga-sat-underlay';
export const IMAGERY_UNDERLAY_MAXZOOM = { touch: 12, desktop: 14 } as const;

interface RasterSpec { type: string; tiles?: string[]; tileSize?: number; attribution?: string }

export function addImageryUnderlay(map: MapLibreMap, touch: boolean, base = 'sat'): boolean {
  if (map.getLayer(IMAGERY_UNDERLAY_LAYER) || !map.getLayer(base)) return false;
  const src = (map.getStyle()?.sources?.[base] ?? null) as RasterSpec | null;
  if (!src || src.type !== 'raster' || !src.tiles?.length) return false;
  const id = `${IMAGERY_UNDERLAY_LAYER}-src`;
  if (!map.getSource(id)) {
    map.addSource(id, { type: 'raster', tiles: src.tiles, tileSize: src.tileSize ?? 256, maxzoom: touch ? IMAGERY_UNDERLAY_MAXZOOM.touch : IMAGERY_UNDERLAY_MAXZOOM.desktop });
  }
  const paint: Record<string, unknown> = { 'raster-fade-duration': 0 };
  for (const k of ['raster-brightness-min', 'raster-brightness-max', 'raster-contrast', 'raster-saturation'] as const) {
    const v = map.getPaintProperty(base, k as never);
    if (v !== undefined) paint[k] = v;
  }
  map.addLayer({ id: IMAGERY_UNDERLAY_LAYER, type: 'raster', source: id, minzoom: GROUND_FALLBACK_ZOOMS[0], paint: paint as never }, base);
  return true;
}

interface StyleLike { sources?: Record<string, RasterSpec & Record<string, unknown>>; layers?: Array<{ id: string; type?: string; paint?: Record<string, unknown> } & Record<string, unknown>> }

/**
 * Puts the coarse underlay into the style itself, as the FIRST source. MapLibre 6.13 loads every raster tile through one FIFO
 * queue (16 parallel, 8 while moving) and enqueues sources in style order, so an underlay added after `sat` waited behind dozens
 * of zoom 20–21 photo tiles and never arrived after a fast pan. First in the style, its ~10 tiles per view go out first.
 */
/** Every God's Eye basemap style goes through here: the coarse underlay first in the style, and the photo cover above the photo. */
export function withImageryUnderlay<T>(style: T, touch: boolean, base = 'sat'): T {
  return withPhotoCover(underlayFirst(style, touch, base));
}

function underlayFirst<T>(style: T, touch: boolean, base: string): T {
  const s = style as unknown as StyleLike;
  if (typeof style !== 'object' || style === null || !s.sources || !s.layers) return style;
  const src = s.sources[base];
  const at = s.layers.findIndex((l) => l.id === base);
  if (!src || src.type !== 'raster' || !src.tiles?.length || at < 0 || s.layers.some((l) => l.id === IMAGERY_UNDERLAY_LAYER)) return style;
  const id = `${IMAGERY_UNDERLAY_LAYER}-src`;
  const underlaySrc = { type: 'raster', tiles: src.tiles, tileSize: src.tileSize ?? 256, maxzoom: touch ? IMAGERY_UNDERLAY_MAXZOOM.touch : IMAGERY_UNDERLAY_MAXZOOM.desktop };
  const paint: Record<string, unknown> = { 'raster-fade-duration': 0 };
  for (const k of ['raster-brightness-min', 'raster-brightness-max', 'raster-contrast', 'raster-saturation']) {
    const v = s.layers[at].paint?.[k];
    if (v !== undefined) paint[k] = v;
  }
  const layers = [...s.layers];
  layers.splice(at, 0, { id: IMAGERY_UNDERLAY_LAYER, type: 'raster', source: id, minzoom: GROUND_FALLBACK_ZOOMS[0], paint });
  return { ...s, sources: { [id]: underlaySrc, ...s.sources }, layers } as unknown as T;
}

/**
 * Photo cover: a background layer drawn right above the basemap photo layers, transparent until the zoom passes the photo's real
 * detail (lib/map/native-zoom.ts sets its opacity ramp per view). Past that zoom the photo is never shown enlarged: the cover hides
 * it and only the drawn roads, markings, vehicles and buildings above it show.
 */
export const PHOTO_COVER_LAYER = 'ga-photo-cover';
/** Zoom levels over which the photo fades out once the view passes its real detail. */
export const PHOTO_COVER_FADE_ZOOMS = 0.5;

export function withPhotoCover<T>(style: T): T {
  const s = style as unknown as StyleLike;
  if (typeof style !== 'object' || style === null || !s.layers || s.layers.some((l) => l.id === PHOTO_COVER_LAYER)) return style;
  let last = -1;
  s.layers.forEach((l, i) => { if (l.type === 'raster') last = i; });
  if (last < 0) return style;
  const layers = [...s.layers];
  layers.splice(last + 1, 0, { id: PHOTO_COVER_LAYER, type: 'background', paint: { 'background-color': GROUND_FALLBACK_COLOR, 'background-opacity': 0 } });
  return { ...s, layers } as unknown as T;
}

/** Opacity ramp for the cover: 0 up to `photoCap`, 1 from `photoCap` + PHOTO_COVER_FADE_ZOOMS; always 0 when there is no cap (vector basemap). */
export function photoCoverOpacity(photoCap: number | null): unknown {
  return photoCap === null ? 0 : ['interpolate', ['linear'], ['zoom'], photoCap, 0, photoCap + PHOTO_COVER_FADE_ZOOMS, 1];
}
