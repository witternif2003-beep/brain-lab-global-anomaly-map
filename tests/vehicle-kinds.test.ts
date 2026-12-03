import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FEDEX_LOGO_URL, LIGHT_KINDS, LIGHT_MODEL_SHARE, VEHICLE_DIMS_M, VEHICLE_KINDS, VM1_2022, WHEELBASE_M, fedexLogoMesh, simVehicleTitle, tailLampMesh, vehicleKind, vehicleMeshes, type VehicleKind } from '../lib/vehicle-meshes';
import { existsSync } from 'node:fs';
import { transitMarkers } from '../lib/ga-live-markers/parse';
import routes from '../lib/ga-live-markers/marta-routes.json';

test('vehicle mix follows FHWA VM-1 2022 shares within 0.5 points', () => {
  for (const mix of [VM1_2022.all, VM1_2022.interstate]) {
    const n = 200_000, got = Object.fromEntries(VEHICLE_KINDS.map((k) => [k, 0])) as Record<VehicleKind, number>;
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

test('model shapes use their published sizes; the light-duty pool keeps its FHWA VM-1 total', () => {
  const IN = 0.0254, near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  assert.ok(near(VEHICLE_DIMS_M['ford-f150'].length, 231.7 * IN) && near(VEHICLE_DIMS_M['ford-f150'].width, 79.9 * IN) && near(VEHICLE_DIMS_M['ford-f150'].height, 75.6 * IN));
  assert.deepEqual(VEHICLE_DIMS_M['mercedes-e'], { length: 4.949, width: 1.88, height: 1.48 });
  assert.deepEqual(VEHICLE_DIMS_M['porsche-911'], { length: 4.519, width: 1.852, height: 1.289 });
  assert.ok(near(VEHICLE_DIMS_M.fedex.length, 290 * IN) && near(VEHICLE_DIMS_M.fedex.height, 108.79 * IN));
  for (const k of Object.keys(WHEELBASE_M) as (keyof typeof WHEELBASE_M)[]) assert.ok(WHEELBASE_M[k] < VEHICLE_DIMS_M[k].length - 1, `${k} wheelbase inside the body`);
  for (const mix of [VM1_2022.all, VM1_2022.interstate]) {
    const light = LIGHT_KINDS.reduce((s, k) => s + mix[k], 0);
    for (const [k, f] of Object.entries(LIGHT_MODEL_SHARE) as [VehicleKind, number][]) assert.ok(Math.abs(mix[k] / light - f) < 1e-12, k);
  }
  assert.equal(VM1_2022.all.bus, 18_490);
  assert.ok(Math.abs(LIGHT_MODEL_SHARE['ford-f150'] - 0.051) < 0.001);
});

test('FedEx truck: logo decal on both box sides, upright, inside the body; popup is just the SIM tag', () => {
  const m = fedexLogoMesh(), p = m.positions.value, uv = m.texCoords.value, n = m.normals.value;
  const { length, height } = VEHICLE_DIMS_M.fedex;
  assert.equal(p.length / 3, 12);
  assert.ok([...uv].every((v) => v >= 0 && v <= 1));
  const xs = new Set<number>();
  for (let i = 0; i < p.length; i += 3) {
    xs.add(Math.sign(p[i]));
    assert.ok(Math.abs(p[i + 1]) < length / 2 && p[i + 2] > 0.4 && p[i + 2] < height, 'decal within the box');
    assert.equal(Math.sign(n[i]), Math.sign(p[i]), 'decal faces outwards');
    const top = p[i + 2] > (height + 0.4) / 2 - 1e-3 ? uv[(i / 3) * 2 + 1] : null;
    if (top !== null && p[i + 2] === Math.max(...[...p].filter((_, j) => j % 3 === 2))) assert.equal(top, 0, 'image top at the decal top');
  }
  assert.deepEqual([...xs].sort(), [-1, 1]);
  for (let t = 0; t < 4; t++) {
    const a = [0, 1, 2].map((j) => [p[t * 9 + j * 3], p[t * 9 + j * 3 + 1], p[t * 9 + j * 3 + 2]]);
    const u = a[1].map((v, j) => v - a[0][j]), w = a[2].map((v, j) => v - a[0][j]);
    assert.ok(Math.sign(u[1] * w[2] - u[2] * w[1]) === Math.sign(n[t * 9]), 'front-facing winding');
  }
  for (let i = 0; i < p.length / 3; i++) for (let j = 0; j < p.length / 3; j++) {
    if (Math.sign(p[i * 3]) !== Math.sign(p[j * 3]) || p[i * 3 + 1] >= p[j * 3 + 1]) continue;
    // Seen from outside, text runs rear-to-front on the right side (+x) and front-to-rear on the left (-x).
    assert.ok(Math.sign(p[i * 3]) > 0 ? uv[i * 2] < uv[j * 2] : uv[i * 2] > uv[j * 2], 'logo reads left-to-right, not mirrored');
  }
  assert.ok(existsSync(`public${FEDEX_LOGO_URL}`));
  assert.equal(simVehicleTitle('fedex'), 'SIM FedEx truck');
  assert.equal(simVehicleTitle('porsche-911'), 'SIM Porsche 911 (simulated, not a real vehicle)');
  assert.equal(simVehicleTitle('semi'), 'SIM big rig (simulated, not a real vehicle)');
  for (const k of LIGHT_KINDS) assert.ok(tailLampMesh(k).positions.value.length > 0);
  assert.ok(readFileSync('lib/traffic-overlay.ts', 'utf8').includes("texture: FEDEX_LOGO_URL"));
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
