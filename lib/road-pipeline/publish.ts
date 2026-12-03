import { z } from 'zod';
import type { EncodedSegment } from './encode';
import type { Freshness } from './types';

/**
 * Publish shapes. `DatexRoadPublication` is DATEX II-shaped JSON (publication header, predefined location with a
 * linear reference, data quality); it is checked by the zod schema below, not by the official CEN/TS 16157 JSON schema,
 * whose 2026 JSON part was not verified. `NgTmddLink` follows the pipeline spec; no "ngTMDD v01" publication was found
 * (ITE lists TMDD v3.1, 2020), so its field names are this pipeline's, not a published standard's.
 */
export interface DataQuality { freshness: Freshness; source: string; sourceUrl: string; dataYear: number; retrievedAt: string; ingestedAt: string; derivedFields: string[]; gatesPassed: string[] }

export const GATES_PASSED = ['A:HPMS-mandatory', 'B:LRS-direction', 'geometry:LINESTRING', 'MUTCD:signal-face'] as const;

const dataQualitySchema = z.object({
  freshness: z.enum(['live', 'delayed', 'historical']), source: z.string().min(1), sourceUrl: z.string().url(), dataYear: z.number().int(),
  retrievedAt: z.string().min(1), ingestedAt: z.string().min(1), derivedFields: z.array(z.string()), gatesPassed: z.array(z.string()).min(1),
});

export const datexRoadPublicationSchema = z.object({
  modelBaseVersion: z.literal('3'),
  securityClassification: z.literal('UNCLASSIFIED'),
  publicationTime: z.string().min(1),
  publicationCreator: z.object({ country: z.literal('us'), nationalIdentifier: z.string().regex(/^US-\d{2}$/) }),
  predefinedLocation: z.object({
    id: z.string().min(1),
    linearReference: z.object({ routeId: z.string().min(1), fromMeasure: z.number(), toMeasure: z.number(), unit: z.literal('mile') }).refine((l) => l.toMeasure > l.fromMeasure, 'toMeasure must exceed fromMeasure'),
    tmcCodes: z.array(z.string()),
    nhpnRecId: z.string().nullable(),
    geometryWkt: z.string().startsWith('LINESTRING'),
  }),
  roadInformation: z.object({ routeSystem: z.enum(['Interstate', 'US_Highway', 'State_Highway', 'Local']), functionalClass: z.number().int().min(1).max(7), throughLanes: z.number().int().positive(), surfaceType: z.number().int(), structureType: z.number().int(), aadt: z.number().nullable() }),
  dataQuality: dataQualitySchema,
});
export type DatexRoadPublication = z.infer<typeof datexRoadPublicationSchema>;

export const NGTMDD_LINK_TYPES = ['freeway', 'arterial', 'collector', 'local'] as const;
export const ngTmddLinkSchema = z.object({
  linkId: z.string().min(1),
  linkType: z.enum(NGTMDD_LINK_TYPES),
  routeDesignator: z.string().min(1),
  beginMeasure: z.number(),
  endMeasure: z.number(),
  laneCount: z.number().int().positive(),
  securityClassification: z.literal('UNCLASSIFIED'),
  dataQuality: dataQualitySchema,
});
export type NgTmddLink = z.infer<typeof ngTmddLinkSchema>;

export function dataQualityOf(e: EncodedSegment): DataQuality {
  const p = e.segment.provenance;
  return { freshness: e.segment.freshness, source: p.source, sourceUrl: p.sourceUrl, dataYear: p.dataYear, retrievedAt: p.retrievedAt, ingestedAt: p.ingestedAt, derivedFields: [...p.derived], gatesPassed: [...GATES_PASSED] };
}

export function toDatex(e: EncodedSegment, publicationTime: string): DatexRoadPublication {
  const s = e.segment;
  return {
    modelBaseVersion: '3', securityClassification: 'UNCLASSIFIED', publicationTime,
    publicationCreator: { country: 'us', nationalIdentifier: `US-${s.stateCode}` },
    predefinedLocation: { id: s.segmentId, linearReference: { ...e.lrs }, tmcCodes: e.tmcCodes, nhpnRecId: e.nhpnRecId, geometryWkt: s.geometryWkt },
    roadInformation: { routeSystem: s.routeSystem, functionalClass: s.functionalClass, throughLanes: s.throughLanes, surfaceType: s.surfaceType, structureType: s.structureType, aadt: s.aadt },
    dataQuality: dataQualityOf(e),
  };
}

/** HPMS F_System 1-3 (Interstate, other freeway/expressway, principal arterial) maps to freeway/arterial, 4-6 collector-ish. */
const linkTypeOf = (fSystem: number): NgTmddLink['linkType'] => (fSystem <= 2 ? 'freeway' : fSystem <= 4 ? 'arterial' : fSystem <= 6 ? 'collector' : 'local');

export function toNgTmdd(e: EncodedSegment): NgTmddLink {
  const s = e.segment;
  return { linkId: s.segmentId, linkType: linkTypeOf(s.functionalClass), routeDesignator: s.routeId, beginMeasure: e.lrs.fromMeasure, endMeasure: e.lrs.toMeasure, laneCount: s.throughLanes, securityClassification: 'UNCLASSIFIED', dataQuality: dataQualityOf(e) };
}
