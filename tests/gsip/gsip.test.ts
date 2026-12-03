import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datumMix, ELEVATION_DATUMS, isVerticalDatumCode, VERTICAL_DATUM_CODES } from '../../lib/ga-terrain/datum';
import { decompose, encodePrimitive, parseWkt } from '../../lib/gsip/wkt';
import { datumGate, eventId, publish } from '../../lib/gsip/pipeline';
import { resolveNec, type NecSnapshot } from '../../lib/gsip/nec';
import { freshnessOf, usgsQuakesToCanonical } from '../../lib/gsip/adapters';
import type { CanonicalFeature } from '../../lib/gsip/types';

const feat = (over: Partial<CanonicalFeature> = {}): CanonicalFeature => ({
  eventId: eventId('t', over.nativeId ?? 'a', '2026-12-02T00:00:00.000Z'), featureTypeDomain: 'Environmental', nativeId: 'a',
  observedAt: '2026-12-02T00:00:00.000Z', geometryWkt: 'POINT(-84.39 33.75)', verticalDatumCode: 32767, freshness: 'live',
  resourceContentOriginator: 'test', attributes: { eventType: 'earthquake' }, ...over,
});
const snap: NecSnapshot = { version: 'test-1', sha256: '0'.repeat(64), classes: { 'Environmental:earthquake': { featureCode: 'TEST_ONLY', parentDictionary: 'DFDD', allowsSurface: false } } };
const opts = (extra = {}) => ({ adapter: 't', feedUrl: 'https://example.test', nec: { snapshot: snap }, necKey: (f: CanonicalFeature) => `Environmental:${String(f.attributes.eventType)}`, now: () => new Date('2026-12-02T00:00:01Z'), ...extra });

test('G1 datum enum: only the five codelist values pass; 5773 is EGM96', () => {
  assert.deepEqual([...VERTICAL_DATUM_CODES], [4979, 3856, 5773, 5796, 32767]);
  assert.ok(!isVerticalDatumCode(5703));
  assert.equal(ELEVATION_DATUMS['aws-terrarium'].code, 5773);
  assert.match(ELEVATION_DATUMS['aws-terrarium'].native, /EGM96/);
  assert.equal(datumGate([feat({ verticalDatumCode: 5703 as never })])[0].reason, 'DATUM_UNDECLARED');
});

test('G2 collection datum mix blocks the whole collection', async () => {
  const r = await publish([feat({ nativeId: 'a' }), feat({ nativeId: 'b', verticalDatumCode: 5773 })], opts());
  assert.equal(r.published.length, 0);
  assert.ok(r.quarantined.some((q) => q.reason === 'DATUM_MIXED'));
});

test('G2 topography: tiles blending 3DEP NAVD88 and AWS EGM96 are flagged, single-source tiles are not', () => {
  assert.equal(datumMix({ onemeter: 65536, aws: 0 }).mixed, false);
  const m = datumMix({ onemeter: 60000, aws: 5536 });
  assert.equal(m.mixed, true);
  assert.equal(m.declared, 32767);
  assert.ok(m.alert && Math.abs(m.offDatumFraction - 5536 / 65536) < 1e-9);
  assert.equal(datumMix({ onemeter: 0, aws: 0 }).fractions.length, 0);
});

test('G3 NEC fails closed with no snapshot and never invents a code', async () => {
  const r = await resolveNec('Environmental:earthquake', { snapshot: null });
  assert.ok('quarantined' in r && r.reason === 'NEC_UNRESOLVED');
  const auth = await resolveNec('x', { live: async () => { throw new Error('401'); } });
  assert.ok('quarantined' in auth && auth.reason === 'NEC_AUTH_FAILED');
  const p = await publish([feat()], opts({ nec: { snapshot: null } }));
  assert.equal(p.published.length, 0);
});

test('G4 NEC falls back to the pinned snapshot and stamps its version', async () => {
  const r = await resolveNec('Environmental:earthquake', { live: async () => { throw new Error('down'); }, snapshot: snap });
  assert.ok(!('quarantined' in r) && r.source === 'snapshot' && r.snapshotVersion === 'test-1');
});

test('G5 aggregates decompose before encoding; encoding an aggregate throws', () => {
  assert.deepEqual(decompose('MULTIPOINT((1 2),(3 4))'), ['POINT(1 2)', 'POINT(3 4)']);
  assert.equal(decompose('MULTIPOLYGON(((0 0,1 0,1 1,0 0)),((2 2,3 2,3 3,2 2)))').length, 2);
  assert.equal(decompose('GEOMETRYCOLLECTION(POINT(1 2),LINESTRING(0 0,1 1))').length, 2);
  assert.throws(() => encodePrimitive('MULTIPOINT((1 2))', {} as never));
  assert.equal(parseWkt('LINESTRING(0 0, 1 1)').kind, 'LINESTRING');
});

test('G6 only GM_Point/GM_Curve/GM_Surface, each with GeometryInfo', async () => {
  const r = await publish([feat({ geometryWkt: 'MULTILINESTRING((0 0,1 1),(2 2,3 3))' })], opts());
  assert.equal(r.published.length, 2);
  for (const p of r.published) {
    assert.equal(p.geometry.kind, 'GM_Curve');
    assert.equal(p.geometry.geometryInfo.verticalCoordMetadata, 32767);
    assert.equal(p.geometry.geometryInfo.interpolationPolicy, 'linear');
  }
});

test('G7 surfaces are rejected where the NEC class disallows them; unsupported interpolation is rejected', async () => {
  const s = await publish([feat({ geometryWkt: 'POLYGON((0 0,1 0,1 1,0 0))' })], opts());
  assert.equal(s.quarantined[0].reason, 'SURFACE_NOT_PERMITTED');
  const i = await publish([feat()], opts({ interpolationPolicy: 'geodesic' as never }));
  assert.equal(i.quarantined[0].reason, 'INTERPOLATION_UNSUPPORTED');
});

test('G8 envelope carries schema, provenance, UNCLASSIFIED, snapshot version and unchanged freshness', async () => {
  for (const fr of ['live', 'partial', 'delayed', 'simulated', 'unavailable', 'reconstructed_estimate'] as const) {
    const [p] = (await publish([feat({ freshness: fr })], opts())).published;
    assert.equal(p.freshness, fr);
    assert.equal(p.schemaVersion, 'gsip-nas/1.0');
    assert.equal(p.securityClassification, 'UNCLASSIFIED');
    assert.equal(p.necSnapshotVersion, 'test-1');
    assert.deepEqual(p.provenance, { adapter: 't', feedUrl: 'https://example.test', nativeId: 'a', parentDictionary: 'DFDD' });
  }
});

test('G9 replay is byte-identical', async () => {
  const a = JSON.stringify(await publish([feat(), feat({ nativeId: 'b' })], opts()));
  const b = JSON.stringify(await publish([feat(), feat({ nativeId: 'b' })], opts()));
  assert.equal(a, b);
  assert.equal(eventId('x', 'y', 'z'), eventId('x', 'y', 'z'));
  assert.notEqual(eventId('x', 'y', 'z'), eventId('x', 'y', 'z2'));
});

test('G10 USGS adapter: 2-D points, depth kept as attribute, freshness from the feed generated time', () => {
  const now = Date.parse('2026-12-02T08:00:00Z');
  const feed = { metadata: { generated: now - 60_000 }, features: [{ id: 'us1', properties: { time: now - 3_600_000, mag: 2.1, place: 'x', type: 'earthquake' }, geometry: { type: 'Point', coordinates: [-84, 33, 10] } }, { id: 'bad', properties: { time: 0, mag: null, place: null, type: 'earthquake' }, geometry: null }] };
  const c = usgsQuakesToCanonical(feed, now);
  assert.equal(c.length, 2);
  assert.equal(c[0].geometryWkt, 'POINT(-84 33)');
  assert.equal(c[1].geometryWkt, '');
  assert.equal(c[0].attributes.depthKm, 10);
  assert.equal(c[0].freshness, 'live');
  assert.equal(freshnessOf(now - 3_600_000, now), 'delayed');
  assert.equal(freshnessOf(undefined, now), 'unavailable');
});

import { readFileSync, readdirSync } from 'node:fs';
import { datumMixFraction, nasSyntaxGate } from '../../lib/gsip/pipeline';
import { primitiveToWkt } from '../../lib/gsip/wkt';

test('Contract: the adapter declares a codelist vertical datum on 1000 sample records, zero undefined', () => {
  const now = Date.parse('2026-12-02T08:00:00Z');
  const features = Array.from({ length: 1000 }, (_, i) => ({ id: `us${i}`, properties: { time: now - i * 1000, mag: 1, place: 'p', type: 'earthquake' }, geometry: { type: 'Point', coordinates: [-84 + i / 1e4, 33, 5] } }));
  const c = usgsQuakesToCanonical({ metadata: { generated: now }, features }, now);
  assert.equal(c.length, 1000);
  assert.ok(c.every((f) => isVerticalDatumCode(f.verticalDatumCode)));
});

test('NAS syntax: malformed records are quarantined with a reason, none silently lost', async () => {
  const now = Date.parse('2026-12-02T08:00:00Z');
  const c = usgsQuakesToCanonical({ metadata: { generated: now }, features: [
    { id: 'ok', properties: { time: now, mag: 1, place: 'p', type: 'earthquake' }, geometry: { type: 'Point', coordinates: [-84, 33] } },
    { id: 'nogeom', properties: { time: now, mag: 1, place: 'p', type: 'earthquake' }, geometry: null },
    { id: 'notime', properties: { time: NaN, mag: 1, place: 'p', type: 'earthquake' }, geometry: { type: 'Point', coordinates: [-84, 33] } },
  ] }, now);
  assert.equal(c.length, 3);
  const r = await publish(c, opts());
  assert.equal(r.published.length + r.quarantined.length, 3);
  assert.equal(r.quarantined.filter((q) => q.reason === 'NAS_SYNTAX').length, 2);
  assert.equal(nasSyntaxGate(feat()), null);
});

test('WP-5.2: datum-mix alert fires above 0.1% off-datum', () => {
  const base = Array.from({ length: 1000 }, (_, i) => feat({ nativeId: `n${i}` }));
  assert.equal(datumMixFraction(base).alert, false);
  const one = [...base.slice(0, 999), feat({ nativeId: 'x', verticalDatumCode: 5773 })];
  assert.equal(datumMixFraction(one).alert, false);
  const two = [...base.slice(0, 998), feat({ nativeId: 'x', verticalDatumCode: 5773 }), feat({ nativeId: 'y', verticalDatumCode: 5773 })];
  assert.equal(datumMixFraction(two).alert, true);
});

test('Round-trip: publish -> WKT -> re-encode gives byte-identical GmPrimitive', async () => {
  for (const wkt of ['POINT(-84.39 33.75)', 'LINESTRING(0 0,1 1,2 0)']) {
    const [p] = (await publish([feat({ geometryWkt: wkt })], opts())).published;
    const again = encodePrimitive(primitiveToWkt(p.geometry), p.geometry.geometryInfo);
    assert.equal(JSON.stringify(again), JSON.stringify(p.geometry));
  }
});

test('Simulated input is published as simulated, never live', async () => {
  const [p] = (await publish([feat({ freshness: 'simulated' })], opts())).published;
  assert.equal(p.freshness, 'simulated');
});

test('WP-4.2 orthogonality: the semantic stream imports no rendering or 3D Tiles code', () => {
  for (const f of readdirSync('lib/gsip')) {
    const src = readFileSync(`lib/gsip/${f}`, 'utf8');
    assert.doesNotMatch(src, /maplibre|deck\.gl|@deck|three|3d-tiles|tileset|cesium/i, f);
  }
});
