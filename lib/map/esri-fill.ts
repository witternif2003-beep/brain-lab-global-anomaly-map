import type { addProtocol as AddProtocol } from 'maplibre-gl';

/**
 * Esri World Imagery has no tile at many street-level zooms (Atlanta: z20 200, z21 404, checked 2026-11-30), and with
 * `blankTile=false` it answers 404. MapLibre leaves a 404 tile blank, so the nearest ground of a tilted close-up drew nothing.
 * This protocol keeps every real tile and, where one is missing, fills it from the nearest ancestor tile, enlarged.
 */
export const ESRI_FILL_PROTOCOL = 'esrifill';
export const ESRI_FILL_TILES = `${ESRI_FILL_PROTOCOL}://{z}/{y}/{x}`;
export const ESRI_TILE_BASE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile';
/** Ancestor levels tried above a missing tile. */
export const ESRI_FILL_MAX_UP = 5;
const MISSING_MAX = 20_000;

export interface AncestorCrop { z: number; x: number; y: number; sx: number; sy: number; size: number }

/** The ancestor `up` levels above tile z/x/y and the square of it (in `px`-wide tile pixels) that covers the tile. */
export function ancestorCrop(z: number, x: number, y: number, up: number, px = 256): AncestorCrop {
  const k = 2 ** up;
  const size = px / k;
  return { z: z - up, x: Math.floor(x / k), y: Math.floor(y / k), sx: (x % k) * size, sy: (y % k) * size, size };
}

export const esriTileUrl = (z: number, y: number, x: number) => `${ESRI_TILE_BASE}/${z}/${y}/${x}?blankTile=false`;

export function parseEsriFillUrl(url: string): { z: number; y: number; x: number } | null {
  const m = new RegExp(`^${ESRI_FILL_PROTOCOL}://(\\d+)/(\\d+)/(\\d+)$`).exec(url);
  return m ? { z: Number(m[1]), y: Number(m[2]), x: Number(m[3]) } : null;
}

const missing = new Set<string>();
const inflight = new Map<string, Promise<Blob | null>>();

/** Tile image, or null when Esri has no tile there (404). Other failures throw so MapLibre retries as usual. */
function fetchTile(z: number, y: number, x: number, signal?: AbortSignal): Promise<Blob | null> {
  const key = `${z}/${y}/${x}`;
  if (missing.has(key)) return Promise.resolve(null);
  const run = async () => {
    let r: Response;
    try {
      r = await fetch(esriTileUrl(z, y, x), { signal });
    } catch (e) {
      // Esri's 404 for a tile it lacks carries no CORS header, so the browser reports it as a network error.
      if (signal?.aborted) throw e;
      if (missing.size >= MISSING_MAX) missing.clear();
      missing.add(key);
      return null;
    }
    if (r.status === 404) {
      if (missing.size >= MISSING_MAX) missing.clear();
      missing.add(key);
      return null;
    }
    if (!r.ok) throw new Error(`Esri tile ${key}: HTTP ${r.status}`);
    return r.blob();
  };
  if (signal) return run();
  let p = inflight.get(key);
  if (!p) {
    p = run().finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

let registered = false;
/** Takes MapLibre's `addProtocol` so this module stays importable outside the browser bundle (tests). */
export function registerEsriFill(addProtocol: typeof AddProtocol): void {
  if (registered || typeof window === 'undefined') return;
  registered = true;
  addProtocol(ESRI_FILL_PROTOCOL, async (params, abortController) => {
    const t = parseEsriFillUrl(params.url);
    if (!t) throw new Error(`bad Esri fill tile ${params.url}`);
    const own = await fetchTile(t.z, t.y, t.x, abortController.signal);
    if (own) return { data: await createImageBitmap(own) };
    for (let up = 1; up <= Math.min(ESRI_FILL_MAX_UP, t.z); up++) {
      const c = ancestorCrop(t.z, t.x, t.y, up);
      const blob = await fetchTile(c.z, c.y, c.x);
      abortController.signal.throwIfAborted();
      if (!blob) continue;
      const bmp = await createImageBitmap(blob);
      const px = bmp.width;
      const s = (c.size * px) / 256;
      const canvas = document.createElement('canvas');
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d canvas unavailable');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, (c.sx * px) / 256, (c.sy * px) / 256, s, s, 0, 0, px, px);
      bmp.close();
      return { data: await createImageBitmap(canvas) };
    }
    throw new Error(`Esri has no imagery at or above ${t.z}/${t.y}/${t.x}`);
  });
}

const ESRI_TILE_RE = new RegExp(`^${ESRI_TILE_BASE.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/(\\d+)/(\\d+)/(\\d+)\\?blankTile=false$`);

/** MapLibre `transformRequest`: sends Esri World Imagery tiles through the fill protocol, every other request unchanged. */
export function esriFillRequest(url: string): { url: string } | undefined {
  const m = ESRI_TILE_RE.exec(url);
  return m ? { url: `${ESRI_FILL_PROTOCOL}://${m[1]}/${m[2]}/${m[3]}` } : undefined;
}
