import type { CanonicalRoadSegment } from './types';

/** Linear reference on the state LRS route (HPMS Begin_Point/End_Point are route milepoints). */
export interface LrsReference { routeId: string; fromMeasure: number; toMeasure: number; unit: 'mile' }
export interface EncodedSegment { segment: CanonicalRoadSegment; lrs: LrsReference; tmcCodes: string[]; nhpnRecId: string | null }

/** NHPN linkage is a lookup the caller supplies (e.g. NHPN v2 RECID by route sign and geometry); null when not linked. */
export type NhpnLookup = (s: CanonicalRoadSegment) => string | null;

export function encodeSegment(s: CanonicalRoadSegment, nhpn: NhpnLookup = () => null): EncodedSegment {
  return {
    segment: s,
    lrs: { routeId: s.routeId, fromMeasure: s.beginPoint, toMeasure: s.endPoint, unit: 'mile' },
    tmcCodes: s.tmcCodes ?? [],
    nhpnRecId: nhpn(s),
  };
}
