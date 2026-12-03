/** feeds -> ingest -> bind -> encode -> publish, with every gate the profile requires. */
import { isVerticalDatumCode } from '../ga-terrain/datum';
import { resolveNec, type NecResolver } from './nec';
import { decompose, encodePrimitive, parseWkt, isAggregate } from './wkt';
import type { CanonicalFeature, GeometryInfoGroup, InterpolationPolicy, PublishedFeature, Quarantine } from './types';

export const SUPPORTED_INTERPOLATIONS: readonly InterpolationPolicy[] = ['linear', 'planar'];

export interface PublishOptions {
  adapter: string;
  feedUrl: string;
  nec: NecResolver;
  necKey: (f: CanonicalFeature) => string;
  interpolationPolicy?: InterpolationPolicy;
  restrictions?: readonly string[];
  now?: () => Date;
}

/** Deterministic event id: same feed, native id and observation time always give the same id, so replay is byte-identical. */
export function eventId(adapter: string, nativeId: string, observedAt: string): string {
  const s = `${adapter}|${nativeId}|${observedAt}`;
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = (h1 ^ s.charCodeAt(i)) * 16777619 >>> 0;
    h2 = (h2 + s.charCodeAt(i) * (i + 7)) >>> 0;
  }
  return `${adapter}-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/** Gate A, NAS structure: required fields present and well formed. Failures are quarantined with the reason, never dropped. */
export function nasSyntaxGate(f: CanonicalFeature): Quarantine | null {
  const missing: string[] = [];
  if (!f.eventId) missing.push('eventId');
  if (!f.nativeId || f.nativeId === 'undefined') missing.push('nativeId');
  if (!f.observedAt || Number.isNaN(Date.parse(f.observedAt))) missing.push('observedAt');
  if (!f.resourceContentOriginator) missing.push('resourceContentOriginator');
  if (!f.geometryWkt) missing.push('geometryWkt');
  else { try { parseWkt(f.geometryWkt); } catch { missing.push('geometryWkt'); } }
  return missing.length ? { quarantined: true, reason: 'NAS_SYNTAX', detail: { fields: missing }, eventId: f.eventId } : null;
}

/** WP-5.2: share of a collection on a datum other than its most common one; the alert threshold is 0.1%. */
export function datumMixFraction(features: CanonicalFeature[]): { declared: number | null; offFraction: number; alert: boolean } {
  const counts = new Map<number, number>();
  for (const f of features) counts.set(f.verticalDatumCode, (counts.get(f.verticalDatumCode) ?? 0) + 1);
  if (!counts.size) return { declared: null, offFraction: 0, alert: false };
  const [declared, n] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
  const offFraction = (features.length - n) / features.length;
  return { declared, offFraction, alert: offFraction > 0.001 };
}

/** G1/G2: the datum enum gate, and the collection datum-mix gate. */
export function datumGate(features: CanonicalFeature[]): Quarantine[] {
  const bad = features
    .filter((f) => !isVerticalDatumCode(f.verticalDatumCode))
    .map<Quarantine>((f) => ({ quarantined: true, reason: 'DATUM_UNDECLARED', detail: { code: f.verticalDatumCode }, eventId: f.eventId }));
  const codes = new Set(features.filter((f) => isVerticalDatumCode(f.verticalDatumCode)).map((f) => f.verticalDatumCode));
  if (codes.size > 1) {
    bad.push({ quarantined: true, reason: 'DATUM_MIXED', detail: { codes: [...codes] } });
  }
  return bad;
}

export interface PublishResult { published: PublishedFeature[]; quarantined: Quarantine[] }

export async function publish(features: CanonicalFeature[], opts: PublishOptions): Promise<PublishResult> {
  const published: PublishedFeature[] = [];
  const quarantined: Quarantine[] = [...datumGate(features)];
  const blocked = new Set(quarantined.filter((q) => q.reason === 'DATUM_MIXED').length ? features.map((f) => f.eventId) : quarantined.map((q) => q.eventId));
  const interpolationPolicy = opts.interpolationPolicy ?? 'linear';
  const now = opts.now ?? (() => new Date());

  for (const f of features) {
    if (blocked.has(f.eventId)) continue;
    const syntax = nasSyntaxGate(f);
    if (syntax) { quarantined.push(syntax); continue; }
    if (!SUPPORTED_INTERPOLATIONS.includes(interpolationPolicy)) {
      quarantined.push({ quarantined: true, reason: 'INTERPOLATION_UNSUPPORTED', detail: { interpolationPolicy }, eventId: f.eventId });
      continue;
    }
    const res = await resolveNec(opts.necKey(f), opts.nec);
    if ('quarantined' in res) { quarantined.push({ ...res, eventId: f.eventId }); continue; }

    let parts: string[];
    try {
      parts = isAggregate(parseWkt(f.geometryWkt).kind) ? decompose(f.geometryWkt) : [f.geometryWkt];
    } catch (e) {
      quarantined.push({ quarantined: true, reason: 'UNSUPPORTED_GEOMETRY', detail: { error: (e as Error).message }, eventId: f.eventId });
      continue;
    }

    const info: GeometryInfoGroup = {
      horizontalCoordMetadata: 'EPSG:4326 WGS 84 (lon, lat, ellipsoidal order as published by the feed)',
      verticalCoordMetadata: f.verticalDatumCode,
      interpolationPolicy,
      restrictions: opts.restrictions ?? ['public-data'],
      securityControls: ['UNCLASSIFIED'],
    };

    for (const [i, part] of parts.entries()) {
      let geometry;
      try { geometry = encodePrimitive(part, info); }
      catch (e) { quarantined.push({ quarantined: true, reason: 'UNSUPPORTED_GEOMETRY', detail: { error: (e as Error).message }, eventId: f.eventId }); continue; }
      if (geometry.kind === 'GM_Surface' && !res.class.allowsSurface) {
        quarantined.push({ quarantined: true, reason: 'SURFACE_NOT_PERMITTED', detail: { featureCode: res.class.featureCode }, eventId: f.eventId });
        continue;
      }
      published.push({
        schemaVersion: 'gsip-nas/1.0',
        eventId: parts.length > 1 ? `${f.eventId}#${i}` : f.eventId,
        featureCode: res.class.featureCode,
        geometry,
        observedAt: f.observedAt,
        publishedAt: now().toISOString(),
        resourceContentOriginator: f.resourceContentOriginator,
        securityClassification: 'UNCLASSIFIED',
        freshness: f.freshness,
        necSnapshotVersion: res.snapshotVersion ?? null,
        provenance: { adapter: opts.adapter, feedUrl: opts.feedUrl, nativeId: f.nativeId, parentDictionary: res.class.parentDictionary },
      });
    }
  }
  return { published, quarantined };
}
