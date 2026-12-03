import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { hpmsToSegment, type HpmsRecord } from '../../lib/road-pipeline/ingest';
import { mutcdSignalFaceRules, validateCrashes, validateSegments, type Validator } from '../../lib/road-pipeline/validate';
import { encodeSegment } from '../../lib/road-pipeline/encode';
import { datexRoadPublicationSchema, ngTmddLinkSchema, toDatex, toNgTmdd } from '../../lib/road-pipeline/publish';
import type { CanonicalCrash, CanonicalRoadSegment, TrafficControlDevice } from '../../lib/road-pipeline/types';

const fx = JSON.parse(readFileSync('tests/fixtures/road-pipeline/hpms-2024-3-states.json', 'utf8')) as { layer: string; retrievedAt: string; sha256: string; records: HpmsRecord[] };
const prov = { source: 'FHWA HPMS National Full Join 2024', sourceUrl: fx.layer, dataYear: 2024, retrievedAt: fx.retrievedAt, ingestedAt: '2026-12-03T00:00:00Z' };
const segs = fx.records.map((r) => hpmsToSegment(r, prov));
const good = segs.find((s) => validateSegments([s]).accepted.length === 1)!;
const crash = (o: Partial<CanonicalCrash> = {}): CanonicalCrash => ({ eventId: 'e1', segmentId: good.segmentId, severityKABCO: 'A', latitude: 33.75, longitude: -84.39, timestampUtc: '2024-05-01T12:00:00Z', mmuccElements: { C2: 1, C4: '121', C7: 12 }, provenance: { ...prov, derived: [] }, ...o });
const down = <T>(name: string): Validator<T> => ({ name, available: () => false, check: () => null });

test('fixture is pinned: sha256 of the records matches the build script', () => {
  const body = JSON.stringify(fx.records, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
  assert.equal(createHash('sha256').update(body).digest('hex'), fx.sha256);
});

test('G1: 1,000 HPMS records from 3 State DOTs carry the mandatory fields (the one without F_System is quarantined)', () => {
  assert.equal(segs.length, 1000);
  assert.deepEqual([...new Set(segs.map((s) => s.stateCode))].sort(), ['01', '13', '45']);
  const r = validateSegments(segs);
  assert.equal(r.accepted.length, 999);
  assert.deepEqual(r.quarantined.map((q) => [q.code, q.detail]), [['HPMS_MISSING_FIELD', 'functionalClass']]);
  assert.ok(r.accepted.filter((s) => s.routeSystem === 'Interstate').every((s) => s.functionalClass === 1), 'Route_Signing 2 agrees with F_System 1');
});

test('G2: an invalid MUTCD signal face is quarantined', () => {
  const two: TrafficControlDevice = { deviceId: 'sig-1', kind: 'vehicular-signal-face', sections: 2, lensInches: [12, 12] };
  const lens: TrafficControlDevice = { deviceId: 'sig-2', kind: 'vehicular-signal-face', sections: 3, lensInches: [12, 10, 12] };
  for (const d of [two, lens]) assert.equal(validateSegments([{ ...good, devices: [d] }]).quarantined[0]?.code, 'MUTCD_DEVICE');
  assert.equal(mutcdSignalFaceRules.check({ deviceId: 'ok', kind: 'vehicular-signal-face', sections: 1, lensInches: [12], continuousGreenArrowOnly: true }), null);
});

test('G3: an invalid KABCO severity is quarantined', () => {
  const r = validateCrashes([crash({ severityKABCO: 'X' as never }), crash()]);
  assert.deepEqual([r.accepted.length, r.quarantined[0].code], [1, 'KABCO_INVALID']);
});

test('G4: a reversed LRS direction is quarantined', () => {
  assert.equal(validateSegments([{ ...good, beginPoint: good.endPoint, endPoint: good.beginPoint }]).quarantined[0].code, 'LRS_DIRECTION');
});

test('G5: MultiPolygon and GeometryCollection are UNSUPPORTED_GEOMETRY', () => {
  for (const geometryWkt of ['MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)))', 'GEOMETRYCOLLECTION (POINT (0 0))', 'MULTILINESTRING ((0 0, 1 1))']) {
    assert.equal(validateSegments([{ ...good, geometryWkt }]).quarantined[0].code, 'UNSUPPORTED_GEOMETRY');
  }
});

test('G6: a validator outage quarantines 100%', () => {
  const r = validateSegments(segs, down('MUTCD'));
  assert.deepEqual([r.accepted.length, r.quarantined.length], [0, 1000]);
  assert.ok(r.quarantined.every((q) => q.code === 'VALIDATOR_UNAVAILABLE'));
  const c = validateCrashes([crash(), crash()], down('FARS KABCO'));
  assert.deepEqual([c.accepted.length, c.quarantined.length], [0, 2]);
});

test('G7: missing MMUCC C2, C4 or C7 is quarantined', () => {
  for (const k of ['C2', 'C4', 'C7']) {
    const m = { C2: 1, C4: '121', C7: 12 } as Record<string, string | number>;
    delete m[k];
    const r = validateCrashes([crash({ mmuccElements: m })]);
    assert.equal(r.quarantined[0].code, 'MMUCC_MISSING');
    assert.match(r.quarantined[0].detail, new RegExp(k));
  }
});

const published = validateSegments(segs).accepted.map((s: CanonicalRoadSegment) => encodeSegment(s));

test('G8: every accepted segment publishes DATEX II-shaped JSON that passes the schema, marked UNCLASSIFIED', () => {
  for (const e of published) {
    const d = toDatex(e, '2026-12-03T00:00:00Z');
    assert.equal(datexRoadPublicationSchema.safeParse(d).success, true, e.segment.segmentId);
    assert.equal(d.securityClassification, 'UNCLASSIFIED');
  }
  const bad = toDatex(published[0], 'x');
  assert.equal(datexRoadPublicationSchema.safeParse({ ...bad, securityClassification: 'SECRET' }).success, false);
});

test('G9: every ngTMDD link is typed and non-null', () => {
  for (const e of published) {
    const l = toNgTmdd(e);
    assert.ok(l && l.linkId && l.linkType);
    assert.equal(ngTmddLinkSchema.safeParse(l).success, true);
  }
});

test('G10: data-quality metadata is non-null and names derived fields', () => {
  for (const e of published) {
    const q = toDatex(e, '2026-12-03T00:00:00Z').dataQuality;
    assert.ok(q.source && q.sourceUrl && q.retrievedAt && q.ingestedAt && q.freshness && q.gatesPassed.length);
    assert.equal(q.derivedFields.includes('structureType'), e.segment.provenance.derived.includes('structureType'));
  }
});
