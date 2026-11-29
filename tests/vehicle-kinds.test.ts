import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VEHICLE_DIMS_M, VEHICLE_KINDS, VM1_2022, vehicleKind, vehicleMeshes } from '../lib/vehicle-meshes';
import { transitMarkers } from '../lib/ga-live-markers/parse';
import routes from '../lib/ga-live-markers/marta-routes.json';

test('vehicle mix follows FHWA VM-1 2022 shares within 0.5 points', () => {
  for (const mix of [VM1_2022.all, VM1_2022.interstate]) {
    const n = 200_000, got = { car: 0, bus: 0, truck: 0, semi: 0 };
    for (let i = 0; i < n; i++) got[vehicleKind(`car-${i % 97}-${i}`, mix)]++;
    const total = VEHICLE_KINDS.reduce((s, k) => s + mix[k], 0);
    for (const k of VEHICLE_KINDS) assert.ok(Math.abs(got[k] / n - mix[k] / total) < 0.005, `${k}: ${got[k] / n} vs ${mix[k] / total}`);
  }
  assert.equal(vehicleKind('car-1-2'), vehicleKind('car-1-2'));
});

test('each kind has its own mesh whose footprint matches its dimensions', () => {
  for (const k of VEHICLE_KINDS) {
    const { body, detail } = vehicleMeshes(k);
    const p = [...body.positions.value, ...detail.positions.value];
    const xs = p.filter((_, i) => i % 3 === 0), ys = p.filter((_, i) => i % 3 === 1), zs = p.filter((_, i) => i % 3 === 2);
    const d = VEHICLE_DIMS_M[k];
    assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - d.length) < 0.1, `${k} length`);
    assert.ok(Math.max(...xs) - Math.min(...xs) <= d.width + 0.05, `${k} width`);
    assert.ok(Math.abs(Math.max(...zs) - d.height) < 0.05, `${k} height`);
    assert.equal(Math.min(...zs), 0, `${k} wheels on the road`);
  }
  assert.ok(Math.abs(VEHICLE_DIMS_M.semi.width - 2.5908) < 1e-3);
  assert.ok(VEHICLE_DIMS_M.semi.length > VEHICLE_DIMS_M.bus.length && VEHICLE_DIMS_M.bus.length > VEHICLE_DIMS_M.truck.length && VEHICLE_DIMS_M.truck.length > VEHICLE_DIMS_M.car.length);
});

test('simulated vehicles carry no on-map text; transit buses keep agency + public route name', () => {
  const src = readFileSync('lib/traffic-overlay.ts', 'utf8');
  assert.ok(!/TextLayer/.test(src) && !src.includes('ga-traffic-sim-labels'));
  const v = { lat: 33.75, lon: -84.39, routeId: '29130', vehicleLabel: '1605', bearing: 90, speedMs: 5, timestamp: Math.floor(Date.now() / 1000) };
  const [m] = transitMarkers([v] as never, 'MARTA', { '29130': '1' });
  assert.equal(m.props.route, '1');
  assert.equal(m.props.routeId, '29130');
  assert.equal(transitMarkers([v] as never, 'MARTA')[0].props.route, '29130');
  assert.equal((routes as unknown as Record<string, [string, number]>)['29130'][0], '1');
});
