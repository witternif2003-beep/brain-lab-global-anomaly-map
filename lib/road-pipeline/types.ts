/**
 * Canonical records for the feeds/ -> ingest/ -> validate/ -> encode/ -> publish/ road pipeline. Field names follow the
 * HPMS Field Manual data items (23 CFR 490.111 incorporates the manual by reference). Anything not carried by a
 * source record stays null and is quarantined by the gates; nothing is filled in to pass a gate.
 */
export type RouteSystem = 'Interstate' | 'US_Highway' | 'State_Highway' | 'Local';
export type KABCO = 'K' | 'A' | 'B' | 'C' | 'O';
export type Freshness = 'live' | 'delayed' | 'historical';

export interface Provenance {
  source: string;
  sourceUrl: string;
  dataYear: number;
  retrievedAt: string;
  ingestedAt: string;
  /** Fields set by a documented coding rule rather than read verbatim from the record. */
  derived: string[];
}

/** MUTCD vehicular signal face as reported by a feed (sections top to bottom, lens sizes in inches). */
export interface SignalFace { deviceId: string; kind: 'vehicular-signal-face'; sections: number; lensInches: number[]; continuousGreenArrowOnly?: boolean }
export type TrafficControlDevice = SignalFace;

export interface CanonicalRoadSegment {
  segmentId: string;
  stateCode: string;
  routeId: string;
  beginPoint: number;
  endPoint: number;
  routeSystem: RouteSystem;
  functionalClass: number;
  throughLanes: number;
  surfaceType: number;
  structureType: number;
  aadt: number | null;
  geometryWkt: string;
  freshness: Freshness;
  tmcCodes?: string[];
  devices?: TrafficControlDevice[];
  provenance: Provenance;
}

export interface CanonicalCrash {
  eventId: string;
  segmentId: string | null;
  severityKABCO: KABCO;
  latitude: number;
  longitude: number;
  timestampUtc: string;
  mmuccElements: Record<string, string | number>;
  provenance: Provenance;
}

export type QuarantineCode =
  | 'HPMS_MISSING_FIELD' | 'LRS_DIRECTION' | 'UNSUPPORTED_GEOMETRY' | 'MUTCD_DEVICE'
  | 'KABCO_INVALID' | 'MMUCC_MISSING' | 'CRASH_LOCATION' | 'VALIDATOR_UNAVAILABLE';

export interface Quarantined<T> { record: T; code: QuarantineCode; detail: string }
export interface GateOutcome<T> { accepted: T[]; quarantined: Quarantined<T>[] }
