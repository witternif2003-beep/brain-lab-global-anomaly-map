import type { Map as MapLibreMap } from 'maplibre-gl';

/** MapLibre's built-in tile LOD (maplibre-gl 6.13 `defaultCalculateTileZoom`): zoom decays over up to 9.3 levels toward the horizon. */
export const MAPLIBRE_DEFAULT_LOD = { levels: 9.314, ratio: 3 } as const;

export interface HorizonLod { levels: number; ratio: number }

/**
 * Tile LOD for pitched views. Desktops keep distant tiles close to the centre zoom (sharper horizon, more tiles). Phones load fewer
 * tiles than MapLibre's default: an iPhone crashed at z16.5, pitch 84 with 956 tiles in view (Nov 2026 crash reports), and a phone
 * using the old sharper setting had 11,496 in view. After a recent crash phones step down once more.
 */
export const PHONE_LOD: HorizonLod = { levels: MAPLIBRE_DEFAULT_LOD.levels, ratio: 2 };
export const PHONE_CRASH_LOD: HorizonLod = { levels: MAPLIBRE_DEFAULT_LOD.levels, ratio: 1.5 };

export function horizonLod(touch: boolean, crashes = 0): HorizonLod {
  if (touch) return { ...(crashes > 0 ? PHONE_CRASH_LOD : PHONE_LOD) };
  if (crashes > 0) return { ...MAPLIBRE_DEFAULT_LOD };
  return { levels: 3, ratio: 8 };
}

/** Applies the LOD to every source now and to sources added later (style swaps, toggled layers). Returns an unsubscribe. */
export function applyHorizonLod(map: MapLibreMap, lod: HorizonLod): () => void {
  const done = new Set<string>();
  const apply = () => {
    const ids = Object.keys(map.getStyle()?.sources ?? {});
    if (ids.every((id) => done.has(id))) return;
    map.setSourceTileLodParams(lod.levels, lod.ratio);
    done.clear();
    ids.forEach((id) => done.add(id));
  };
  const onStyle = () => {
    done.clear();
    apply();
  };
  map.on('style.load', onStyle);
  map.on('sourcedata', apply);
  if (map.isStyleLoaded()) apply();
  window.__gaHorizonLod = lod;
  return () => {
    map.off('style.load', onStyle);
    map.off('sourcedata', apply);
  };
}

declare global {
  interface Window { __gaHorizonLod?: HorizonLod }
}
