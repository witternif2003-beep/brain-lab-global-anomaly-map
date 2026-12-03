/** Public-standards GSIP/NAS feature stream types. Classification is UNCLASSIFIED: every input is an open public feed. */
import type { VerticalDatumCode } from '../ga-terrain/datum';

export type { VerticalDatumCode };
export type FreshnessState = 'live' | 'partial' | 'delayed' | 'simulated' | 'unavailable' | 'reconstructed_estimate';
export type GsipDomain = 'Aeronautical' | 'Maritime' | 'Environmental' | 'Transportation' | 'Infrastructure';
export type ParentDictionary = 'AIXM' | 'S-57' | 'DFDD' | 'MIDB' | 'NATO_AML';
export type InterpolationPolicy = 'linear' | 'planar';

export interface GeometryInfoGroup {
  horizontalCoordMetadata: string;
  verticalCoordMetadata: VerticalDatumCode;
  interpolationPolicy: InterpolationPolicy;
  restrictions: readonly string[];
  securityControls: readonly string[];
}

export interface GmPrimitive {
  kind: 'GM_Point' | 'GM_Curve' | 'GM_Surface';
  coordinates: readonly number[] | readonly (readonly number[])[];
  geometryInfo: GeometryInfoGroup;
}

export interface CanonicalFeature {
  eventId: string;
  featureTypeDomain: GsipDomain;
  nativeId: string;
  observedAt: string;
  geometryWkt: string;
  verticalDatumCode: VerticalDatumCode;
  freshness: FreshnessState;
  resourceContentOriginator: string;
  attributes: Record<string, unknown>;
}

export interface NecClass { featureCode: string; parentDictionary: ParentDictionary; allowsSurface: boolean }
export interface BoundFeature extends CanonicalFeature { necClass: NecClass; resolutionSource: 'live' | 'snapshot'; snapshotVersion?: string }
export interface Quarantine { quarantined: true; reason: QuarantineReason; detail: Record<string, unknown>; eventId?: string }
export type QuarantineReason =
  | 'DATUM_UNDECLARED' | 'DATUM_MIXED' | 'NAS_SYNTAX' | 'NEC_UNRESOLVED' | 'NEC_AUTH_FAILED'
  | 'INTERPOLATION_UNSUPPORTED' | 'SURFACE_NOT_PERMITTED' | 'UNSUPPORTED_GEOMETRY';

export interface PublishedFeature {
  schemaVersion: 'gsip-nas/1.0';
  eventId: string;
  featureCode: string;
  geometry: GmPrimitive;
  observedAt: string;
  publishedAt: string;
  resourceContentOriginator: string;
  securityClassification: 'UNCLASSIFIED';
  freshness: FreshnessState;
  necSnapshotVersion: string | null;
  provenance: { adapter: string; feedUrl: string; nativeId: string; parentDictionary: ParentDictionary };
}
