/**
 * Vertical datum of every elevation source behind the topography layer, as the five-value GSIP VerticalClusterGeoKey codelist.
 * NAVD88 is not in that codelist, so 3DEP heights are carried as 32767 (user-defined) with their EPSG code named, never silently
 * relabelled as a geoid in the list.
 */
export const VERTICAL_DATUM_CODES = [4979, 3856, 5773, 5796, 32767] as const;
export type VerticalDatumCode = (typeof VERTICAL_DATUM_CODES)[number];

export const isVerticalDatumCode = (n: unknown): n is VerticalDatumCode =>
  typeof n === 'number' && (VERTICAL_DATUM_CODES as readonly number[]).includes(n);

export interface ElevationDatum {
  /** Source id used in the tiler's render stats. */
  id: 'threedep-1m' | 'aws-terrarium';
  label: string;
  code: VerticalDatumCode;
  /** The datum's own EPSG code and name, which is what the data actually declares. */
  native: string;
  /** Where that declaration comes from. */
  evidence: string;
  url: string;
}

/**
 * - 3DEP 1 m: the S1M GeoTIFF carries VerticalCSTypeGeoKey 5703 ("NAD83(2011) / Conus Albers + NAVD88 height"), and USGS's product
 *   metadata states bare-earth values are metres referenced to NAVD88 (read 2026-12-02).
 * - AWS/Mapzen Terrain Tiles: composited from SRTM, GMTED and national DEMs; tilezen documents SRTM elevations as metres referenced
 *   to the WGS84/EGM96 geoid (read 2026-12-02). Other contributing sources carry their own national datums, so the mosaic is only
 *   approximately EGM96 — treated here as 5773 with that limit stated.
 */
export const ELEVATION_DATUMS: Record<ElevationDatum['id'], ElevationDatum> = {
  'threedep-1m': {
    id: 'threedep-1m',
    label: 'USGS 3DEP 1 m lidar DEM',
    code: 32767,
    native: 'EPSG:5703 NAVD88 height (orthometric, metres)',
    evidence: 'VerticalCSTypeGeoKey 5703 in the S1M GeoTIFF; USGS ScienceBase product metadata',
    url: 'https://www.usgs.gov/3d-elevation-program',
  },
  'aws-terrarium': {
    id: 'aws-terrarium',
    label: 'AWS/Mapzen Terrain Tiles (SRTM, GMTED, national DEMs)',
    code: 5773,
    native: 'EGM96 geoid height (metres), approximate for non-SRTM contributors',
    evidence: 'tilezen/joerd formats.md: SRTM elevations are metres referenced to the WGS84/EGM96 geoid',
    url: 'https://registry.opendata.aws/terrain-tiles/',
  },
};

export interface DatumMix {
  /** Fraction of the tile's pixels from each source, 0-1. */
  fractions: { source: ElevationDatum['id']; pixels: number; fraction: number; code: VerticalDatumCode }[];
  /** The datum of the source that filled most pixels. */
  declared: VerticalDatumCode;
  /** True when more than one vertical datum contributed to the same tile. */
  mixed: boolean;
  /** Share of pixels on a datum other than the declared one, 0-1. */
  offDatumFraction: number;
  /** Fires at the spec's 0.1% threshold. */
  alert: boolean;
  note: string;
}

/** Vertical offset between NAVD88 and the EGM96 geoid is not applied; it is a real difference, so a mixed tile is reported, not blended silently. */
export const MIX_ALERT_FRACTION = 0.001;

export function datumMix(pixels: { onemeter: number; aws: number }): DatumMix {
  const total = pixels.onemeter + pixels.aws;
  const parts = [
    { source: 'threedep-1m' as const, pixels: pixels.onemeter },
    { source: 'aws-terrarium' as const, pixels: pixels.aws },
  ].filter((p) => p.pixels > 0);
  const fractions = parts.map((p) => ({ ...p, fraction: total ? p.pixels / total : 0, code: ELEVATION_DATUMS[p.source].code }));
  if (!fractions.length) {
    return { fractions, declared: 32767, mixed: false, offDatumFraction: 0, alert: false, note: 'No elevation pixels: no datum is declared and no height is treated as zero.' };
  }
  const top = fractions.reduce((a, b) => (b.pixels > a.pixels ? b : a));
  const off = fractions.filter((f) => f.code !== top.code).reduce((s, f) => s + f.fraction, 0);
  const mixed = new Set(fractions.map((f) => f.code)).size > 1;
  return {
    fractions,
    declared: top.code,
    mixed,
    offDatumFraction: off,
    alert: off > MIX_ALERT_FRACTION,
    note: mixed
      ? `Mixed vertical datums in one tile: ${(off * 100).toFixed(2)}% of pixels are ${ELEVATION_DATUMS[fractions.find((f) => f.code !== top.code)!.source].native}, the rest ${ELEVATION_DATUMS[top.source].native}. The NAVD88-to-EGM96 separation is not applied, so heights across the seam can differ by the geoid-to-NAVD88 offset (metres in Georgia).`
      : `Single vertical datum: ${ELEVATION_DATUMS[top.source].native}.`,
  };
}
