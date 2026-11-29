import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VEHICLE_DIMS_M, VEHICLE_KINDS, VM1_2022, vehicleKind, vehicleMeshes } from '../lib/vehicle-meshes';
import { decodeVehiclePositions, transitLabel } from '../lib/transit/gtfs-rt';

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

test('simulated vehicles carry no on-map text; only agency transit is labelled', () => {
  const src = readFileSync('lib/traffic-overlay.ts', 'utf8');
  const texts = [...src.matchAll(/new TextLayer<(\w+)>/g)].map((m) => m[1]);
  assert.deepEqual(texts, ['TransitAgent']);
  assert.ok(!src.includes('ga-traffic-sim-labels'));
  assert.equal(transitLabel({ route: '110', routeType: 3 }), 'MARTA bus 110');
});

const varint = (n: number) => { const o: number[] = []; while (n > 127) { o.push((n & 127) | 128); n = Math.floor(n / 128); } o.push(n); return o; };
const field = (tag: number, body: number[]) => [...varint(tag * 8 + 2), ...varint(body.length), ...body];
const str = (tag: number, s: string) => field(tag, [...new TextEncoder().encode(s)]);
const f32 = (tag: number, v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return [tag * 8 + 5, ...b]; };

test('GTFS-realtime decoder reads vehicle, route and position; route name only from routes.txt', () => {
  const vp = [...field(1, str(5, 'R1')), ...field(2, [...f32(1, 33.75), ...f32(2, -84.39), ...f32(3, 90), ...f32(5, 6.5)]), ...varint(5 * 8), ...varint(1_795_991_218), ...field(8, [...str(1, '2305'), ...str(2, '1605')])];
  const noPos = [...field(1, str(5, 'R1'))];
  const buf = new Uint8Array([...field(1, [...str(1, '2.0'), ...varint(3 * 8), ...varint(1_795_991_221)]), ...field(2, [...str(1, 'e1'), ...field(4, vp)]), ...field(2, [...str(1, 'e2'), ...field(4, noPos)])]);
  const f = decodeVehiclePositions(buf, { R1: ['110', 3] });
  assert.equal(f.timestamp, 1_795_991_221);
  assert.equal(f.vehicles.length, 1);
  const v = f.vehicles[0];
  assert.deepEqual([v.id, v.label, v.route, v.routeType, v.timestamp], ['2305', '1605', '110', 3, 1_795_991_218]);
  assert.ok(Math.abs(v.lat - 33.75) < 1e-5 && Math.abs(v.lon + 84.39) < 1e-4 && v.bearing === 90);
  assert.equal(decodeVehiclePositions(buf, {}).vehicles[0].route, 'R1');
});
