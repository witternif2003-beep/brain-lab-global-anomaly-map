import type { Map as MapLibreMap } from 'maplibre-gl';

/**
 * The God's Eye map canvas is transparent so the star canvas shows around the globe. At street zoom that also meant any
 * imagery tile not yet drawn showed stars "through" the ground. This background layer, drawn first (and so into the
 * terrain drapes, MapLibre 6.13 LAYERS_TO_TEXTURES), fills undrawn imagery with a neutral soil/vegetation tone from zoom 10.
 * It sits below every basemap layer, so loaded imagery always covers it.
 */
export const GROUND_FALLBACK_LAYER = 'ga-ground-fallback';
export const GROUND_FALLBACK_COLOR = '#4f5541';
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
