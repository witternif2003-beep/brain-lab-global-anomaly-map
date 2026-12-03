import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { FT, HPMS_SOURCES, SPEC_CLASSES, SPEC_LAYER, bearingDiff, centreWarrant, edgeWarrant, estimateSpec, matchSegments, runs, specFromHpms, specFromHpmsLanes, specProps, type HpmsAttrs } from '../../lib/road-specs/specs';
import { buildSpecFeatures, clipLine, fetchHpms, encodeSpecTile, tileBounds } from '../../lib/road-specs/tile';
import { SPEC_TILE_VERSION, specLayerSpecs, specPopupHtml } from '../../lib/road-specs/layer';
import { ROAD_CLASSES, roadWidthM } from '../../lib/ga-roads-overlay';

const local = (o: Partial<HpmsAttrs> = {}): HpmsAttrs => ({ f_system: 7, facility_type: 2, through_lanes: 2, lane_width: 10, aadt: null, urban_id: 3817, sample_id: null, ...o });

test('MUTCD 3B.02 centre-line warrants', () => {
  assert.equal(centreWarrant(7, true, 2, 20, 9000, true), 0, 'local streets are not warranted');
  assert.equal(centreWarrant(5, true, 2, 20, 6000, true), 1, 'urban collector, 20 ft, 6,000 AADT: shall');
  assert.equal(centreWarrant(5, true, 2, 20, 4000, true), 0.5, 'urban collector at 4,000 AADT: should');
  assert.equal(centreWarrant(5, true, 2, 18, 3000, false), 0.5, 'rural collector, 18 ft, 3,000 AADT: should');
  assert.equal(centreWarrant(7, true, 3, 33, null, true), 1, 'three or more lanes: shall');
  assert.equal(centreWarrant(4, false, 2, 24, 20000, true), 0, 'one-way roads have no centre line');
});

test('MUTCD 3B.10 edge-line warrants', () => {
  assert.equal(edgeWarrant(1, 36, null, true), 1);
  assert.equal(edgeWarrant(3, 24, 7000, false), 1);
  assert.equal(edgeWarrant(3, 24, 7000, true), 0);
  assert.equal(edgeWarrant(7, 20, null, false), 0);
});

test('HPMS section to spec: imperial width, one-way from facility type, source label', () => {
  const s = specFromHpms(local(), false)!;
  assert.equal(s.widthFt, 20);
  assert.ok(Math.abs(s.widthM - 20 * FT) < 1e-9);
  assert.equal(s.source, 'hpms-inventory');
  assert.equal(s.centre + s.edge + s.laneLines, 0);
  const ow = specFromHpms(local({ facility_type: 1, through_lanes: 3, lane_width: 11, sample_id: '123' }), false)!;
  assert.equal(ow.oneway, true);
  assert.equal(ow.widthFt, 33);
  assert.equal(ow.source, 'hpms-sample');
  assert.equal(ow.laneLines, 0.5);
  assert.equal(specFromHpms(local({ lane_width: null }), false), null);
  assert.equal(estimateSpec('minor', false).source, 'estimate');
  assert.equal(estimateSpec('service', true).widthFt, 12);
});

test('segment matching gates distance and bearing', () => {
  const lat = 33.77, dLat = 3 / 110_540;
  const osm: [number, number][] = [[-84.39, lat], [-84.389, lat]];
  const near = { attrs: local(), coords: [[-84.3905, lat + dLat], [-84.3885, lat + dLat]] as [number, number][] };
  const far = { attrs: local(), coords: [[-84.3905, lat + 20 * dLat], [-84.3885, lat + 20 * dLat]] as [number, number][] };
  const cross = { attrs: local(), coords: [[-84.3895, lat - 0.001], [-84.3895, lat + 0.001]] as [number, number][] };
  assert.deepEqual(matchSegments(osm, [far, near], lat), [1]);
  assert.deepEqual(matchSegments(osm, [far], lat), [-1]);
  assert.deepEqual(matchSegments(osm, [cross], lat), [-1], 'a crossing street never lends its width');
  assert.equal(bearingDiff(10, 190), 0);
  assert.equal(bearingDiff(0, 90), 90);
});

test('runs split where the matched section changes', () => {
  const c: [number, number][] = [[0, 0], [1, 0], [2, 0], [3, 0]];
  assert.deepEqual(runs(c, [0, 0, -1]).map((r) => [r.line, r.coords.length]), [[0, 3], [-1, 2]]);
});

test('clipLine keeps only the part inside the tile', () => {
  const b = { w: 0, s: 0, e: 1, n: 1 };
  assert.deepEqual(clipLine([[-1, 0.5], [2, 0.5]], b), [[[0, 0.5], [1, 0.5]]]);
  assert.deepEqual(clipLine([[2, 2], [3, 3]], b), []);
});

test('tile round-trip carries source dimensions and falls back to labelled estimates', () => {
  const x = 8702, y = 13114, b = tileBounds(15, x, y);
  const lat = (b.n + b.s) / 2, lon0 = b.w + (b.e - b.w) * 0.2, lon1 = b.w + (b.e - b.w) * 0.8;
  const osm = [{ cls: 'minor', oneway: false, coords: [[lon0, lat], [lon1, lat]] as [number, number][] }, { cls: 'service', oneway: false, coords: [[lon0, lat + 0.002], [lon1, lat + 0.002]] as [number, number][] }];
  const hpms = [{ attrs: local({ lane_width: 12 }), coords: [[lon0, lat], [lon1, lat]] as [number, number][] }];
  const { features, matched, segments } = buildSpecFeatures(osm, hpms, lat);
  assert.equal(segments, 2);
  assert.equal(matched, 1);
  const vt = new VectorTile(new PbfReader(encodeSpecTile(features, 15, x, y)));
  const l = vt.layers[SPEC_LAYER];
  const props = Array.from({ length: l.length }, (_, i) => l.feature(i).properties);
  assert.ok(props.some((p) => p.src === 'hpms-inventory' && p.width_ft === 24 && p.class === 'minor'));
  assert.ok(props.some((p) => p.src === 'estimate' && p.width_ft === 12 && p.class === 'service'));
});

test('layer specs: one asphalt layer plus warranted paint only, popup states the source', () => {
  const specs = specLayerSpecs();
  assert.equal(specs.length, 10);
  assert.equal(specs.filter((s) => s.id.endsWith('asphalt')).length, 1);
  for (const s of specs.filter((s) => !s.id.endsWith('asphalt'))) assert.match(JSON.stringify(s.filter), /centre|edge|lane_lines/);
  const html = specPopupHtml(specProps('minor', specFromHpms(local(), false)!));
  assert.match(html, /20 ft paved travel way/);
  assert.match(html, /not a sample-panel measurement/);
  assert.match(html, /none warranted/);
});

test('HPMS outage: falls back to the FHWA national 2024 copy and labels the year', async () => {
  const b = tileBounds(15, 8724, 13115);
  const seen: string[] = [];
  const fetcher = (async (url: string) => {
    seen.push(String(url));
    if (String(url).startsWith(HPMS_SOURCES[0].layer)) return new Response(JSON.stringify({ error: { code: 500, message: 'The connection attempt failed.' } }), { status: 200 });
    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ properties: { ROUTE_ID: 'R1', F_SYSTEM: 4, FACILITY_TYPE: 2, THROUGH_LANES: 4, LANE_WIDTH: null, SAMPLE_ID: null }, geometry: { type: 'LineString', coordinates: [[b.w, b.s], [b.e, b.s]] } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await fetchHpms(8724, 13115, fetcher);
  assert.equal(seen.length, 2);
  assert.equal(r.year, 2024);
  assert.match(seen[1], /STATE_ID%3D13/);
  assert.equal(r.lines[0].attrs.through_lanes, 4, 'uppercase national fields are normalised');
  const s = specFromHpmsLanes(r.lines[0].attrs, false, 'secondary')!;
  assert.equal(s.source, 'hpms-lanes');
  assert.equal(s.lanes, 4);
  assert.equal(specFromHpms(r.lines[0].attrs, false), null, 'no reported lane width is never shown as a measured one');
  const html = specPopupHtml({ ...specProps('secondary', s), hpms_year: 2024 });
  assert.match(html, /FHWA HPMS 2024 lane count; lane width not reported/);
});

test('HPMS outage on every source fails closed to labelled estimates', async () => {
  const fetcher = (async () => new Response(JSON.stringify({ error: { message: 'down' } }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(fetchHpms(8724, 13115, fetcher));
  assert.equal(specFromHpmsLanes(local({ through_lanes: null }), false, 'minor'), null);
});

test('every road class: estimates equal the overlay lane table, ramps are one lane, highways keep their markings', () => {
  assert.deepEqual([...SPEC_CLASSES], [...ROAD_CLASSES]);
  for (const c of ROAD_CLASSES) for (const ow of [true, false]) assert.ok(Math.abs(estimateSpec(c, ow).widthM - roadWidthM(c, ow)) < 1e-9, `${c} ${ow}`);
  const m = estimateSpec('motorway', true);
  assert.equal(m.widthFt, 36);
  assert.deepEqual([m.edge, m.centre, m.laneLines], [1, 0, 1]);
  assert.deepEqual([estimateSpec('primary', false).centre, estimateSpec('minor', false).centre], [1, 0]);
  const r = estimateSpec('motorway', true, true);
  assert.deepEqual([r.lanes, r.widthFt, r.edge, r.laneLines], [1, 12, 0, 0]);
});

test('divided roads: a two-way HPMS section on an OSM carriageway gets half its lanes; unsplittable records fail closed', () => {
  const c = specFromHpms(local({ f_system: 1, facility_type: 2, through_lanes: 6, lane_width: 12 }), true)!;
  assert.deepEqual([c.lanes, c.widthFt, c.oneway, c.edge], [3, 36, true, 1]);
  assert.equal(specFromHpms(local({ facility_type: 2, through_lanes: 5, lane_width: 12 }), true), null);
  assert.equal(specFromHpms(local({ facility_type: 2, through_lanes: 4, lane_width: 12 }), false)!.widthFt, 48);
});

test('ramps are never matched to HPMS and spec tiles are versioned', () => {
  const lat = 33.78, lon0 = -84.39, lon1 = -84.389;
  const hpms = [{ attrs: local({ f_system: 1, through_lanes: 8, lane_width: 12 }), coords: [[lon0, lat], [lon1, lat]] as [number, number][] }];
  const { features } = buildSpecFeatures([{ cls: 'motorway', oneway: true, ramp: true, coords: [[lon0, lat], [lon1, lat]] }], hpms, lat, 2024);
  assert.equal(features[0].properties.src, 'estimate');
  assert.equal(features[0].properties.width_ft, 12);
  assert.ok(SPEC_TILE_VERSION >= 2);
});
