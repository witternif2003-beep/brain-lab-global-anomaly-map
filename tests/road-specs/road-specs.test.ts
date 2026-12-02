import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { FT, SPEC_LAYER, bearingDiff, centreWarrant, edgeWarrant, estimateSpec, matchSegments, runs, specFromHpms, specProps, type HpmsAttrs } from '../../lib/road-specs/specs';
import { buildSpecFeatures, clipLine, encodeSpecTile, tileBounds } from '../../lib/road-specs/tile';
import { specLayerSpecs, specPopupHtml } from '../../lib/road-specs/layer';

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
