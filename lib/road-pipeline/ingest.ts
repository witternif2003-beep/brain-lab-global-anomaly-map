import type { CanonicalRoadSegment, Provenance, RouteSystem } from './types';

/** Raw HPMS Full Join attributes (FHWA ArcGIS field names) and Esri polyline paths in lon/lat. */
export interface HpmsRecord { attributes: Record<string, string | number | null>; paths: [number, number][][] }

/**
 * HPMS Route_Signing to route system: 2 Interstate, 3 U.S., 4 State; every other code (county, municipal, unsigned, ...)
 * is Local. Code values from the HPMS Field Manual item list, not re-checked against the manual (FHWA page returned 403).
 */
export function routeSystemOf(routeSigning: number | null, fSystem: number | null): RouteSystem {
  if (routeSigning === 2) return 'Interstate';
  if (routeSigning === 3) return 'US_Highway';
  if (routeSigning === 4) return 'State_Highway';
  if (routeSigning == null && fSystem === 1) return 'Interstate';
  return 'Local';
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function pathsToWkt(paths: [number, number][][]): string {
  const ring = (p: [number, number][]) => `(${p.map(([x, y]) => `${x} ${y}`).join(', ')})`;
  if (paths.length === 1) return `LINESTRING ${ring(paths[0])}`;
  return `MULTILINESTRING (${paths.map(ring).join(', ')})`;
}

/**
 * HPMS section to canonical segment. Missing mandatory items become NaN/'' so Gate A quarantines them; the one coding
 * rule applied is Structure_Type: HPMS reports it only on sections carried by a structure, so an absent value is coded 0
 * ("no structure reported") and listed in provenance.derived.
 */
export function hpmsToSegment(r: HpmsRecord, prov: Omit<Provenance, 'derived'>): CanonicalRoadSegment {
  const a = r.attributes;
  const state = num(a.STATE_ID);
  const stateCode = state == null ? '' : String(state).padStart(2, '0');
  const routeId = typeof a.ROUTE_ID === 'string' ? a.ROUTE_ID.trim() : '';
  const begin = num(a.BEGIN_POINT) ?? Number.NaN, end = num(a.END_POINT) ?? Number.NaN;
  const derived: string[] = [];
  let structureType = num(a.STRUCTURE_TYPE);
  if (structureType == null) { structureType = 0; derived.push('structureType'); }
  const tmc = typeof a.TRAVEL_TIME_CODE === 'string' && a.TRAVEL_TIME_CODE.trim() ? [a.TRAVEL_TIME_CODE.trim()] : undefined;
  return {
    segmentId: `${stateCode}:${routeId}:${begin}-${end}`,
    stateCode, routeId, beginPoint: begin, endPoint: end,
    routeSystem: routeSystemOf(num(a.RouteSigning), num(a.F_SYSTEM)),
    functionalClass: num(a.F_SYSTEM) ?? Number.NaN,
    throughLanes: num(a.THROUGH_LANES) ?? Number.NaN,
    surfaceType: num(a.SURFACE_TYPE) ?? Number.NaN,
    structureType,
    aadt: num(a.AADT),
    geometryWkt: pathsToWkt(r.paths),
    freshness: 'historical',
    ...(tmc ? { tmcCodes: tmc } : {}),
    provenance: { ...prov, derived },
  };
}
