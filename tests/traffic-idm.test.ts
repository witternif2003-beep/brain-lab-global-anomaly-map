import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { FREE_SPEED_MS, IDM_S0_M, LANE_WIDTH_M, MIN_GAP_M, SIM_LANES, TrafficSim, footprintsTouch, idmAccel, laneLat, vehicleLength, type CarAgent, type LngLat } from '../lib/traffic-sim';
import { VEHICLE_DIMS_M } from '../lib/vehicle-meshes';
import { asphaltWays, localWays } from '../lib/traffic-local';
import { ROAD_LANES } from '../lib/ga-roads-overlay';
import { isNight, beamMesh, nightLampMesh } from '../lib/vehicle-lights';
import { VEHICLE_KINDS } from '../lib/vehicle-meshes';
import { PARAPET_PROUD_M } from '../lib/traffic-bridges';

const I75: LngLat[] = [0, 1, 2, 3, 4].map((i) => [-84.39, 33.70 + (i * 0.145) / 4] as LngLat);

/** Smallest bumper gap between any two vehicles whose lateral positions overlap (same lane or mid-change). */
function minGap(sim: TrafficSim): number {
  let min = Infinity;
  const byEdge = new Map<number, CarAgent[]>();
  for (const a of sim.agents) byEdge.set(a.edgeIndex, [...(byEdge.get(a.edgeIndex) ?? []), a]);
  for (const [ei, cars] of byEdge) {
    const len = sim.edges[ei].length;
    for (let i = 0; i < cars.length; i++) for (let j = 0; j < cars.length; j++) {
      const f = cars[i], l = cars[j];
      if (f === l || Math.abs((f.lat ?? 0) - (l.lat ?? 0)) >= 2.6) continue;
      const d = (((l.offsetDistance - f.offsetDistance) % len) + len) % len;
      if (d > len / 2) continue;
      min = Math.min(min, d - (vehicleLength(f) + vehicleLength(l)) / 2);
    }
  }
  return min;
}

test('IDM: free road accelerates toward v0, closing on a stopped leader brakes hard', () => {
  assert.ok(idmAccel('car', 20, 30, Infinity, 0) > 0);
  assert.ok(Math.abs(idmAccel('car', 30, 30, Infinity, 0)) < 1e-9);
  assert.ok(idmAccel('car', 30, 30, 20, 0) < -3);
  assert.ok(idmAccel('semi', 20, 30, Infinity, 0) < idmAccel('car', 20, 30, Infinity, 0));
});

test('mixed traffic never overlaps: 2 simulated minutes of jam + free flow, all kinds, gaps ≥ MIN_GAP_M', () => {
  const sim = new TrafficSim([I75], 3000);
  assert.ok(new Set(sim.agents.map((a) => a.kind)).size >= 3);
  assert.ok(minGap(sim) >= IDM_S0_M - 1e-6, `spawn gap ${minGap(sim)}`);
  for (let s = 0; s < 120; s++) {
    sim.tick(1000);
    assert.ok(minGap(sim) >= MIN_GAP_M - 1e-6, `t=${s}s gap ${minGap(sim)}`);
  }
  assert.ok(sim.agents.some((a) => a.lane !== undefined && a.lane > 0));
});

test('a fast car overtakes a slow big rig by changing lanes, without touching it', () => {
  const sim = new TrafficSim([I75], 2, undefined, [{ level: 1 }]);
  const [rig, car] = sim.agents;
  Object.assign(rig, { kind: 'semi', lane: 0, fromLane: 0, lat: laneLat(0), offsetDistance: 2000, speed: FREE_SPEED_MS * 0.8, v0f: 0.8 });
  Object.assign(car, { kind: 'car', lane: 0, fromLane: 0, lat: laneLat(0), offsetDistance: 1900, speed: FREE_SPEED_MS * 1.1, v0f: 1.1, lcWait: 0 });
  let changed = false;
  for (let s = 0; s < 600; s++) {
    sim.tick(100);
    if (car.lane !== 0) changed = true;
    assert.ok(minGap(sim) >= MIN_GAP_M - 1e-6);
  }
  assert.ok(changed, 'car never left the rig lane');
  assert.ok(car.offsetDistance > rig.offsetDistance + 100, `car ${car.offsetDistance} rig ${rig.offsetDistance}`);
  assert.equal(SIM_LANES, 3);
});

test('headlights: night in Atlanta at 23:00 UTC in late November, day at 17:00 UTC', () => {
  assert.equal(isNight(new Date('2026-11-29T23:30:00Z'), -84.39, 33.75), true);
  assert.equal(isNight(new Date('2026-11-29T17:00:00Z'), -84.39, 33.75), false);
  for (const k of VEHICLE_KINDS) {
    assert.equal(beamMesh(k).positions.value.length, 18);
    assert.ok(nightLampMesh(k).positions.value.length > 0);
  }
});

test('bridge parapets stand proud of the deck edge (no coplanar z-fighting)', () => {
  assert.ok(PARAPET_PROUD_M > 0);
});

test('local roads: two-way minor road gets one lane each way on the right of travel, at the class speed, no overlaps', async () => {
  const { localWays, coverGrid, mostlyCovered, LOCAL_SPEED_MPH } = await import('../lib/traffic-local');
  const ways = localWays('minor', 0);
  assert.equal(ways.length, 2);
  assert.deepEqual(ways.map((w) => w.dir), [1, -1]);
  assert.equal(ways[0].way.lanes, 1);
  assert.ok(ways[0].way.latBase > 1 && ways[0].way.latBase < 2, String(ways[0].way.latBase));
  assert.equal(localWays('motorway', 0).length, 0);
  assert.equal(localWays('primary', 1).length, 1);
  const road: LngLat[] = [[-84.30, 33.80], [-84.30, 33.81]];
  const sim = new TrafficSim([road, [...road].reverse()], 1000, undefined, undefined, ways.map((w) => w.way));
  assert.ok(sim.agents.length > 5);
  const v = LOCAL_SPEED_MPH.minor * 0.44704;
  assert.ok(sim.agents.every((a) => a.speed <= v * 1.12 + 1e-9 && (a.lat ?? 0) > 1));
  for (let s = 0; s < 60; s++) sim.tick(1000);
  assert.ok(minGap(sim) >= MIN_GAP_M - 1e-6);
  assert.ok(sim.agents.every((a) => a.lane === 0));
  assert.equal(mostlyCovered(coverGrid([road]), road), true);
  assert.equal(mostlyCovered(coverGrid([road]), [[-84.29, 33.80], [-84.29, 33.81]]), false);
});

test('rebuild keeps vehicles: same-key edges carry their vehicles over unchanged; new edges spawn within the cap', () => {
  const a = new TrafficSim([I75], 500, undefined, undefined, undefined, ['k1']);
  for (let s = 0; s < 10; s++) a.tick(1000);
  const before = a.agents.map((x) => `${x.id}@${x.offsetDistance.toFixed(3)}`);
  const other: LngLat[] = I75.map(([x, y]) => [x + 0.05, y] as LngLat);
  const b = new TrafficSim([I75, other], 500, undefined, undefined, undefined, ['k1', 'k2']);
  const carried = b.adopt(a);
  assert.equal(carried, before.length);
  assert.deepEqual(b.agents.filter((x) => x.edgeIndex === 0).map((x) => `${x.id}@${x.offsetDistance.toFixed(3)}`), before);
  assert.ok(b.agents.length <= 500);
});

test('bridge deck mesh: one smooth surface, deck top at ground + offset per vertex, parapets above it', async () => {
  const { bridgeDeckMesh } = await import('../lib/bridge-mesh');
  const coords: LngLat[] = [[-84.39, 33.70], [-84.39, 33.7005], [-84.39, 33.701]];
  const line = { coords, ground: [300, 290, 300], layers: [1, 1, 1], offsets: [0, 10, 0], onBridge: true };
  const m = bridgeDeckMesh([{ line, width: 10, color: '#414449' }], coords[0]);
  const z = m.positions.value.filter((_, i) => i % 3 === 2);
  assert.ok(z.length > 0 && z.length % 3 === 0);
  assert.equal(Math.max(...z).toFixed(2), (300 + 0.81).toFixed(2));
  const tops = [...new Set([...z].map((v) => v.toFixed(2)))];
  assert.ok(tops.includes('300.00'), tops.join());
  for (let i = 0; i < m.normals.value.length; i += 3) assert.ok(Math.abs(Math.hypot(m.normals.value[i], m.normals.value[i + 1], m.normals.value[i + 2]) - 1) < 1e-4);
});

test('headlights ×2: lamp face area doubles and beam opacity doubles vs the previous 0.2 m lamp / alpha 70', async () => {
  const { HEADLIGHT_GAIN, BEAM_ALPHA } = await import('../lib/vehicle-lights');
  assert.equal(HEADLIGHT_GAIN, 2);
  assert.equal(BEAM_ALPHA, 140);
  const p = nightLampMesh('car').positions.value;
  const xs: number[] = [], zs: number[] = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0) { xs.push(p[i]); zs.push(p[i + 2]); }
  const right = xs.filter((x) => x > 0);
  const w = Math.max(...right) - Math.min(...right), h = Math.max(...zs) - Math.min(...zs);
  assert.ok(Math.abs(w * h - 2 * 0.4 * 0.2) < 1e-3, `area ${w * h}`);
});

function touching(sim: TrafficSim): number {
  const f = sim.agents.map((a) => sim.footprint(a));
  let n = 0;
  for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) if (footprintsTouch(f[i], f[j])) n++;
  return n;
}

test('footprint test: side by side in adjacent 12 ft lanes clear, nose to tail touching, a bridge 6 m up clear', () => {
  const fp = (x: number, y: number, z = 0, kind: keyof typeof VEHICLE_DIMS_M = 'fedex') => ({ x, y, z, ux: 0, uy: 1, hl: VEHICLE_DIMS_M[kind].length / 2 + 0.05, hw: VEHICLE_DIMS_M[kind].width / 2 + 0.05, r: 6 });
  assert.equal(footprintsTouch(fp(0, 0), fp(LANE_WIDTH_M, 0)), false);
  assert.equal(footprintsTouch(fp(0, 0), fp(0, VEHICLE_DIMS_M.fedex.length - 0.05)), true);
  assert.equal(footprintsTouch(fp(0, 0), fp(0, 0, 6)), false);
  assert.equal(footprintsTouch(fp(0, 0), { x: 3, y: 0, z: 0, ux: 1, uy: 0, hl: 2.5, hw: 1, r: 3 }), true, 'crossing at right angles');
});

test('vehicles on crossing lines never touch: 3 simulated minutes at an at-grade crossing, cross traffic still gets through', () => {
  const NS: LngLat[] = [[-84.39, 33.745], [-84.39, 33.755]];
  const EW: LngLat[] = [[-84.396, 33.75], [-84.384, 33.75]];
  const sim = new TrafficSim([NS, EW], 400, undefined, [{ level: 1 }, { level: 1 }]);
  assert.equal(touching(sim), 0, 'spawns');
  assert.ok(sim.agents.some((a) => a.edgeIndex === 1));
  let held = 0, ewMoved = 0;
  for (let s = 0; s < 180; s++) {
    const before = new Map(sim.agents.map((a) => [a, a.offsetDistance]));
    for (let k = 0; k < 10; k++) {
      sim.tick(100);
      held += sim.held;
      assert.equal(sim.residualTouches, 0);
    }
    assert.equal(touching(sim), 0, `t=${s}s`);
    for (const a of sim.agents) if (a.edgeIndex === 1) { const len = sim.edges[1].length; ewMoved += (((a.offsetDistance - before.get(a)!) % len) + len) % len; }
  }
  assert.ok(held > 0, 'nobody ever had to yield at the crossing');
  assert.ok(ewMoved > 5_000, `cross traffic moved ${ewMoved} m`);
});

test('a road on a bridge 6 m above another: no yielding, no touching', () => {
  const NS: LngLat[] = [[-84.39, 33.745], [-84.39, 33.755]];
  const EW: LngLat[] = [[-84.396, 33.75], [-84.384, 33.75]];
  const sim = new TrafficSim([NS, EW], 400, [[0, 0], [6, 6]], [{ level: 1 }, { level: 1 }]);
  let held = 0;
  for (let s = 0; s < 600; s++) { sim.tick(100); held += sim.held; }
  assert.equal(held, 0);
  assert.equal(touching(sim), 0);
});

test('every lane of every simulated carriageway lies inside the drawn asphalt, for the widest vehicle', () => {
  const widest = Math.max(...Object.values(VEHICLE_DIMS_M).map((d) => d.width));
  for (const cls of Object.keys(ROAD_LANES)) for (const oneway of [1, 0]) for (const ramp of [false, true]) {
    const l = ROAD_LANES[cls], laneW = l.laneFt * 0.3048;
    const half = ((ramp ? 1 : oneway ? l.oneway : l.twoWay) * laneW) / 2;
    const ways = [...asphaltWays(cls, oneway, ramp), ...(ramp || cls === 'service' ? [] : localWays(cls, oneway))];
    for (const { way } of ways) {
      assert.ok(widest < (way.laneW ?? LANE_WIDTH_M), `${cls}: ${widest} m vehicle in a ${way.laneW} m lane`);
      for (let lane = 0; lane < way.lanes; lane++) {
        const c = laneLat(lane, way.lanes, way.laneW) + way.latBase;
        assert.ok(Math.abs(c) + widest / 2 <= half + 1e-9, `${cls} oneway=${oneway} ramp=${ramp} lane ${lane}: edge at ${Math.abs(c) + widest / 2} m, asphalt ${half} m`);
      }
    }
  }
  assert.equal(asphaltWays('motorway', 1, true)[0].way.lanes, 1, 'ramps get one lane');
});
