import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPropertyExpression, featureFilter, latest } from '@maplibre/maplibre-gl-style-spec';
import { addGaRoadOverlay, CASING_MAX_ZOOM, M_PER_PX_Z16, ROAD_LANES } from '../../lib/ga-roads-overlay';
import { addRoadMarkings, LINE_W_M } from '../../lib/road-markings';

/** Permanent guard for "only show road between the white lines": asphalt = travel lanes exactly, edge lines on the asphalt edge. */
type Spec = { id: string; minzoom?: number; maxzoom?: number; filter?: unknown; paint?: Record<string, unknown> };
function capture(): Spec[] {
  const layers: Spec[] = [];
  const map = { getSource: () => ({}), getLayer: (id: string) => layers.find((l) => l.id === id), addLayer: (l: Spec) => layers.push(l), getLayersOrder: () => layers.map((l) => l.id), moveLayer: () => {}, on: () => {}, setPaintProperty: () => {}, setLayoutProperty: () => {} };
  addGaRoadOverlay(map as never);
  addRoadMarkings(map as never);
  return layers;
}
const LINE_PAINT = (latest as unknown as Record<string, Record<string, unknown>>).paint_line;
const evalPaint = (spec: Spec, prop: string, zoom: number, properties: Record<string, unknown>) => {
  const v = spec.paint?.[prop];
  if (v === undefined) return 0;
  const r = createPropertyExpression(v, 'p', LINE_PAINT[prop] as never);
  assert.equal(r.result, 'success', `${spec.id} ${prop}`);
  return (r.value as { evaluate: (g: unknown, f: unknown) => number }).evaluate({ zoom }, { type: 2, properties });
};
const shows = (spec: Spec, zoom: number, properties: Record<string, unknown>) =>
  (spec.minzoom ?? 0) <= zoom && zoom < (spec.maxzoom ?? 24) && featureFilter(spec.filter as never, 'f').filter({ zoom }, { type: 2, properties } as never);
const mPerPx = (z: number) => M_PER_PX_Z16 / 2 ** (z - 16);
const FT = 0.3048;
const ZOOMS = [16, 17, 18.5, 20, 22];
const CASES = Object.keys(ROAD_LANES).flatMap((cls) => [0, 1].flatMap((oneway) => [0, 1].map((ramp) => ({ class: cls, oneway, ramp }))));

test('street-zoom asphalt is exactly the travel lanes: lanes × lane width, ramps one lane, no shoulders', () => {
  const road = capture().find((l) => l.id === 'ga-roads-line')!;
  for (const p of CASES) for (const z of ZOOMS) {
    const l = ROAD_LANES[p.class];
    const want = (p.ramp ? 1 : p.oneway ? l.oneway : l.twoWay) * l.laneFt * FT;
    const got = evalPaint(road, 'line-width', z, p) * mPerPx(z);
    assert.ok(Math.abs(got - want) < 1e-6, `${JSON.stringify(p)} z${z}: ${got} m drawn, ${want} m of lanes`);
  }
});

test('no outline/casing strip and no other layer widens a road at street zoom', () => {
  const layers = capture();
  assert.ok(CASING_MAX_ZOOM <= 14);
  const casing = layers.find((l) => l.id === 'ga-roads-casing');
  assert.ok(!casing || (casing.maxzoom ?? 24) <= 14);
  const ids = layers.filter((l) => !l.id.startsWith('ga-road-mark-')).map((l) => l.id).sort();
  assert.deepEqual(ids, ['ga-roads-casing', 'ga-roads-line'], 'a new road-surface layer must go through this test');
});

test('white/yellow edge lines sit on the asphalt edge, never inside or outside it', () => {
  const layers = capture();
  const road = layers.find((l) => l.id === 'ga-roads-line')!;
  const marks = layers.filter((l) => l.id.startsWith('ga-road-mark-'));
  for (const p of CASES) for (const z of ZOOMS) {
    if (!shows(road, z, p)) continue;
    const halfAsphalt = (evalPaint(road, 'line-width', z, p) * mPerPx(z)) / 2;
    const on = marks.filter((m) => shows(m, z, p));
    if (p.ramp || p.class === 'service') { assert.equal(on.length, 0, `${JSON.stringify(p)} is unmarked`); continue; }
    const outer = Math.max(...on.map((m) => (Math.abs(evalPaint(m, 'line-offset', z, p)) + evalPaint(m, 'line-gap-width', z, p) / 2) * mPerPx(z)));
    assert.ok(Math.abs(outer - halfAsphalt) < 1e-6, `${JSON.stringify(p)} z${z}: edge line centre ${outer} m, asphalt edge ${halfAsphalt} m`);
    assert.ok(outer + LINE_W_M / 2 - halfAsphalt <= LINE_W_M / 2 + 1e-6);
  }
});

test('tunnels are not drawn on the surface from street zoom', () => {
  const layers = capture();
  const road = layers.find((l) => l.id === 'ga-roads-line')!;
  const tunnel = { class: 'secondary', oneway: 0, ramp: 0, brunnel: 'tunnel' };
  assert.equal(shows(road, 15, tunnel), true);
  for (const z of ZOOMS) {
    assert.equal(shows(road, z, tunnel), false, `z${z}`);
    assert.equal(layers.filter((l) => l.id.startsWith('ga-road-mark-') && shows(l, z, tunnel)).length, 0);
  }
});
