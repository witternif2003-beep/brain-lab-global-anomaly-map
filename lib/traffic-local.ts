import { LANES } from './road-markings';
import { ROAD_LANES } from './ga-roads-overlay';
import { haversineM, type LineWay, type LngLat } from './traffic-sim';

/**
 * SIMULATED vehicles on local roads (OSM primary…minor) at street zoom, so a road in view is not empty.
 * Lane counts/widths are the same per-class assumptions the lane markings use (lib/road-markings.ts LANES; OpenMapTiles
 * has no lane data). Free speeds and densities are ESTIMATES: Georgia's statutory limits (O.C.G.A. § 40-6-181) could not
 * be retrieved; IIHS lists 65 mph as Georgia's maximum on roads other than Interstates (iihs.org, read 2026-11-29).
 */
export const LOCAL_SIM_MIN_ZOOM = 15;
export const LOCAL_CLASSES = ['primary', 'secondary', 'tertiary', 'minor'] as const;
export const LOCAL_SPEED_MPH: Record<string, number> = { primary: 45, secondary: 45, tertiary: 35, minor: 25 };
/** Vehicles per km per direction (estimate). */
export const LOCAL_DENSITY_PER_KM: Record<string, number> = { primary: 20, secondary: 15, tertiary: 10, minor: 6 };

/** Carriageways to simulate for one OSM line: forward (+1) and/or reversed (−1), each in the right half of the road. */
export function localWays(cls: string, oneway?: number): { dir: 1 | -1; way: LineWay }[] {
  const l = LANES[cls];
  if (!l || !(cls in LOCAL_SPEED_MPH)) return [];
  const laneW = l.laneFt * 0.3048;
  const base = { laneW, speedMs: LOCAL_SPEED_MPH[cls] * 0.44704 };
  if (oneway === 1 || oneway === -1) {
    const lanes = Math.max(1, l.oneway);
    return [{ dir: oneway, way: { ...base, lanes, latBase: 0, densityPerKm: LOCAL_DENSITY_PER_KM[cls] * lanes } }];
  }
  const lanes = Math.max(1, Math.floor(l.twoWay / 2));
  const way: LineWay = { ...base, lanes, latBase: (lanes * laneW) / 2, densityPerKm: LOCAL_DENSITY_PER_KM[cls] * lanes };
  return [{ dir: 1, way }, { dir: -1, way }];
}

/**
 * Carriageways for an OSM motorway/trunk line sized to the asphalt drawn for it (lib/ga-roads-overlay.ts ROAD_LANES; ramps are
 * drawn one lane wide), so every lane a vehicle can use lies inside the drawn road. Speeds and densities stay the motorway defaults.
 */
export function asphaltWays(cls: string, oneway?: number, ramp?: boolean): { dir: 1 | -1; way: LineWay }[] {
  const l = ROAD_LANES[cls] ?? ROAD_LANES.minor;
  const laneW = l.laneFt * 0.3048;
  if (ramp) return [{ dir: oneway === -1 ? -1 : 1, way: { lanes: 1, laneW, latBase: 0 } }];
  if (oneway === 1 || oneway === -1) return [{ dir: oneway, way: { lanes: Math.max(1, l.oneway), laneW, latBase: 0 } }];
  // A two-way road drawn one lane wide has no room for opposing traffic side by side: simulate one direction, centred.
  if (l.twoWay < 2) return [{ dir: 1, way: { lanes: 1, laneW, latBase: 0 } }];
  const lanes = Math.max(1, Math.floor(l.twoWay / 2));
  return [1, -1].map((dir) => ({ dir: dir as 1 | -1, way: { lanes, laneW, latBase: (lanes * laneW) / 2 } }));
}

const CELL_DEG = 0.0002;
const cellKey = (c: LngLat) => `${Math.round(c[0] / CELL_DEG)},${Math.round(c[1] / CELL_DEG)}`;

/** Points every ~`stepM` metres along a line, ends included. */
function samples(line: LngLat[], stepM = 10): LngLat[] {
  const out: LngLat[] = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const n = Math.max(1, Math.ceil(haversineM(a, b) / stepM));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** ~20 m grid cells (and neighbours) touched by the given lines. */
export function coverGrid(lines: LngLat[][]): Set<string> {
  const g = new Set<string>();
  for (const l of lines) for (const [x, y] of samples(l)) {
    const cx = Math.round(x / CELL_DEG), cy = Math.round(y / CELL_DEG);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) g.add(`${cx + dx},${cy + dy}`);
  }
  return g;
}

/** True when over half of the line runs alongside lines already in `grid` (e.g. a TomTom flow line on the same road). */
export function mostlyCovered(grid: Set<string>, line: LngLat[]): boolean {
  if (!grid.size) return false;
  const pts = samples(line);
  return pts.filter((p) => grid.has(cellKey(p))).length > pts.length / 2;
}
