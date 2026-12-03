import { LIGHT_KINDS, VEHICLE_DIMS_M, VM1_2022, vehicleKind, type VehicleKind } from './vehicle-meshes';
/**
 * Agent-based traffic SIMULATION along motorway polylines (linear referencing). These are synthetic agents,
 * not observed vehicles: 30% of each line is a deterministic jam zone (200 vehicles/km at 15 km/h); the rest is
 * free flow (35/km at the 70 mph Interstate limit). When a line carries a TomTom `traffic_level` (current / free-flow
 * speed), the whole line instead runs at NOMINAL_FREE_FLOW_MS × level with density interpolated by jamFactor.
 * Each line has SIM_LANES lanes (local roads: their own count per direction, see LineWay). Vehicles follow the one ahead with the Intelligent Driver Model (Treiber, Hennecke &
 * Helbing 2000, arxiv.org/abs/cond-mat/0002177) and change lanes to pass with MOBIL (Kesting, Treiber & Helbing 2007,
 * mtreiber.de/publications/MOBIL_TRB.pdf), so faster vehicles overtake slower ones and never overlap.
 */
export type LngLat = [number, number];

/** 7× the original 5/km free-flow density. */
export const FREE_DENSITY_PER_KM = 35;
/** Jam density per line (all lanes); vehicles that would not fit with their length + IDM_S0_M gap are not spawned. */
export const JAM_DENSITY_PER_KM = 200;
/** Georgia's posted limit on rural and urban Interstates, 70 mph (IIHS speed-limit table, iihs.org, read 2026-11-29). */
export const FREE_SPEED_MS = 70 * 0.44704;
export const JAM_SPEED_MS = 15 / 3.6;
export const JAM_FRACTION = 0.3;
export const MAX_AGENTS_DESKTOP = 15_000;
/** Phones at full quality; SAFE applies once the GPU-memory latch engages (lib/map/touch-gpu-budget.ts). */
export const MAX_AGENTS_TOUCH = 6_000;
export const MAX_AGENTS_TOUCH_SAFE = 2_000;
export const MIN_EDGE_M = 200;
/** TomTom flow lines are tile-clipped and short; keep anything from 10 m and at most the 2,000 longest. */
export const MIN_FLOW_EDGE_M = 10;
export const MAX_FLOW_EDGES = 2000;
/** TomTom relative flow tiles give only the speed ratio, not km/h, so free-flow speed is the nominal 70 mph limit. */
export const NOMINAL_FREE_FLOW_MS = FREE_SPEED_MS;
export const CRAWL_SPEED_MS = 5 / 3.6;

/** Per-line flow from TomTom: speed = nominal × level (crawl floor, 0 when closed), density 35→200 /km as jamFactor 0→10. */
/** Per-line carriageway: lane count, lateral offset of the carriageway centre (m, + = right of travel), and an optional fixed free speed + density (local roads). */
export interface LineWay {
  lanes: number;
  laneW?: number;
  latBase: number;
  speedMs?: number;
  densityPerKm?: number;
}

export interface LineFlow {
  level: number | null;
  closed?: boolean;
}

export function flowSpeedMs(f: LineFlow): number {
  if (f.closed) return 0;
  const v = typeof f.level === 'number' && Number.isFinite(f.level) ? Math.min(1, Math.max(0, f.level)) : 1;
  return Math.max(CRAWL_SPEED_MS, NOMINAL_FREE_FLOW_MS * v);
}

export function flowDensityPerKm(f: LineFlow): number {
  if (f.closed) return JAM_DENSITY_PER_KM;
  const v = typeof f.level === 'number' && Number.isFinite(f.level) ? Math.min(1, Math.max(0, f.level)) : 1;
  const jf = Math.round(10 * (1 - v));
  return FREE_DENSITY_PER_KM + ((JAM_DENSITY_PER_KM - FREE_DENSITY_PER_KM) * jf) / 10;
}

const R_EARTH = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle bearing a→b, degrees clockwise from north in [0, 360). */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export interface SimEdge {
  coords: LngLat[];
  /** Vertex elevations in metres (0 when unknown). */
  elev: number[];
  /** Cumulative distance to each vertex, metres. */
  cum: number[];
  length: number;
  /** Jam zone starts here and runs JAM_FRACTION × length forward, wrapping past the end. */
  jamStart: number;
  /** Set when the line comes from TomTom flow: one speed for the whole line, no synthetic jam zone. */
  flow?: { speedMs: number; densityPerKm: number };
  lanes: number;
  laneW: number;
  latBase: number;
  /** Stable line identity across rebuilds (TomTom key or OSM vertex key), used to keep vehicles on screen. */
  key?: string;
  /** True for local-road lines: fixed speed, not refreshed from TomTom. */
  local?: boolean;
}

/** Deterministic [0, 1) hash so jam placement is stable across reloads. */
export function unitHash(n: number): number {
  let h = (n ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Whole cars for an expected count: floor plus a seeded chance of one more, so short tile-clipped lines (e.g. 100 m × 5/km = 0.5) aren't all empty. */
export function carCount(expected: number, seed: number): number {
  if (!(expected > 0)) return 0;
  const n = Math.floor(expected);
  return n + (unitHash(seed + 0x5bd1e995) < expected - n ? 1 : 0);
}

export function buildEdge(coords: LngLat[], seed: number, elev?: number[], flow?: LineFlow, way?: LineWay): SimEdge {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversineM(coords[i - 1], coords[i]));
  const length = cum[cum.length - 1] ?? 0;
  const e: SimEdge = { coords, elev: elev ?? coords.map(() => 0), cum, length, jamStart: unitHash(seed) * length, lanes: Math.max(1, way?.lanes ?? SIM_LANES), laneW: way?.laneW ?? LANE_WIDTH_M, latBase: way?.latBase ?? 0 };
  if (flow) e.flow = { speedMs: flowSpeedMs(flow), densityPerKm: flowDensityPerKm(flow) };
  else if (way?.speedMs !== undefined) {
    e.flow = { speedMs: way.speedMs, densityPerKm: way.densityPerKm ?? FREE_DENSITY_PER_KM };
    e.local = true;
  }
  return e;
}

function speedAt(e: SimEdge, d: number): number {
  return e.flow ? e.flow.speedMs : inJam(e, d) ? JAM_SPEED_MS : FREE_SPEED_MS;
}

export function inJam(e: SimEdge, d: number): boolean {
  const rel = (((d - e.jamStart) % e.length) + e.length) % e.length;
  return rel < JAM_FRACTION * e.length;
}

/** Position, elevation and bearing at distance `d` metres along the edge (clamped to the line). */
export function positionAt(e: SimEdge, d: number): { position: LngLat; elevM: number; bearing: number } {
  const t = Math.max(0, Math.min(e.length, d));
  let lo = 0;
  let hi = e.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (e.cum[mid] <= t) lo = mid;
    else hi = mid;
  }
  const a = e.coords[lo];
  const b = e.coords[hi];
  const seg = e.cum[hi] - e.cum[lo];
  const f = seg > 0 ? (t - e.cum[lo]) / seg : 0;
  return {
    position: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f],
    elevM: e.elev[lo] + (e.elev[hi] - e.elev[lo]) * f,
    bearing: bearingDeg(a, b),
  };
}

/** Lanes per simulated line and lane width: the motorway one-way estimate in lib/road-markings.ts LANES (OSM tiles carry no lane count). */
export const SIM_LANES = 3;
export const LANE_WIDTH_M = 12 * 0.3048;
/** Lateral speed while changing lanes: one 12 ft lane in ~4 s (an estimate, not measured). */
export const LANE_CHANGE_MS = 0.9;
/** IDM parameters by kind. T, s0 and b follow traffic-simulation.de/info/info_IDM.html (car / truck columns); a is inside its stated
 * realistic 0.8–2.5 m/s² range. v0 = road speed × the driver's factor (heavy vehicles a little slower; spread is an estimate). */
const CAR_IDM = { a: 1.2, b: 3.0, T: 1.5, v0Lo: 0.9, v0Hi: 1.12 };
export const IDM: Record<VehicleKind, { a: number; b: number; T: number; v0Lo: number; v0Hi: number }> = {
  ...(Object.fromEntries(LIGHT_KINDS.map((k) => [k, CAR_IDM])) as Record<'car' | 'ford-f150' | 'mercedes-e' | 'porsche-911' | 'fedex', typeof CAR_IDM>),
  bus: { a: 0.8, b: 2.0, T: 1.7, v0Lo: 0.88, v0Hi: 1.0 },
  truck: { a: 0.8, b: 2.0, T: 1.7, v0Lo: 0.88, v0Hi: 1.0 },
  semi: { a: 0.6, b: 2.0, T: 1.7, v0Lo: 0.85, v0Hi: 0.98 },
};
export const IDM_S0_M = 2;
/** MOBIL: politeness p in the 0–0.5 "realistic" band, b_safe 4 m/s², threshold 0.2 m/s² (traffic-simulation.de/info/info_MOBIL.html);
 * a small keep-right bias (an estimate) so vehicles return right after passing. */
export const MOBIL = { p: 0.2, bSafe: 4, aThr: 0.2, keepRight: 0.1 };
/** Hard floor on bumper-to-bumper gap: the sim never lets two vehicles in a lane come closer than this. */
export const MIN_GAP_M = 0.5;
const SUBSTEP_S = 0.1;

export interface CarAgent {
  id: string;
  edgeIndex: number;
  offsetDistance: number;
  speed: number;
  bearing: number;
  position: LngLat;
  elevM: number;
  /** Simulated vehicle type, drawn from FHWA VM-1 2022 vehicle-mile shares (lib/vehicle-meshes.ts). */
  kind: VehicleKind;
  /** Lane index, 0 = rightmost; `fromLane` differs while the vehicle is still crossing over. */
  lane?: number;
  fromLane?: number;
  /** Lateral offset from the line, metres, positive to the right of travel. */
  lat?: number;
  /** Driver's desired-speed factor (× road speed). */
  v0f?: number;
  /** Seconds until the next lane-change check. */
  lcWait?: number;
  /** IDM acceleration from the last step, m/s². */
  acc?: number;
}

export const vehicleLength = (a: Pick<CarAgent, 'kind'>): number => VEHICLE_DIMS_M[a.kind].length;
export const laneLat = (lane: number, lanes = SIM_LANES, laneW = LANE_WIDTH_M): number => ((lanes - 1) / 2 - lane) * laneW;

/** IDM acceleration of `me` behind a leader at bumper gap `gap` m moving at `vLead` (Infinity gap = open road). */
export function idmAccel(kind: VehicleKind, v: number, v0: number, gap: number, vLead: number): number {
  const p = IDM[kind];
  const free = v0 < 0.1 ? (v > 0 ? -p.b : 0) : p.a * (1 - (v / v0) ** 4);
  if (!Number.isFinite(gap)) return free;
  const sStar = IDM_S0_M + Math.max(0, v * p.T + (v * (v - vLead)) / (2 * Math.sqrt(p.a * p.b)));
  return free - p.a * (sStar / Math.max(gap, 0.1)) ** 2;
}

/** Forward distance from `from` to `to` along a ring of length `len`, in [0, len). */
const ahead = (from: number, to: number, len: number) => (((to - from) % len) + len) % len;

function shift(p: LngLat, bearing: number, rightM: number): LngLat {
  if (!rightM) return p;
  const b = rad(bearing);
  const east = rightM * Math.cos(b), north = -rightM * Math.sin(b);
  return [p[0] + (east / (R_EARTH * Math.cos(rad(p[1])))) * (180 / Math.PI), p[1] + (north / R_EARTH) * (180 / Math.PI)];
}

export class TrafficSim {
  readonly edges: SimEdge[];
  readonly agents: CarAgent[] = [];
  private byEdge: CarAgent[][] = [];
  private readonly maxAgents: number;

  constructor(lines: LngLat[][], maxAgents = MAX_AGENTS_DESKTOP, elevations?: number[][], flows?: (LineFlow | undefined)[], ways?: (LineWay | undefined)[], keys?: (string | undefined)[]) {
    this.maxAgents = maxAgents;
    this.edges = lines
      .map((c, i) => Object.assign(buildEdge(c, i, elevations?.[i], flows?.[i], ways?.[i]), keys?.[i] ? { key: keys[i] } : {}))
      .filter((e) => e.coords.length >= 2 && e.length >= (e.flow ? MIN_FLOW_EDGE_M : MIN_EDGE_M));
    const counts = this.edges.map((e) => {
      const km = e.length / 1000;
      if (e.flow) return { jam: 0, free: e.flow.densityPerKm * km };
      return { jam: JAM_DENSITY_PER_KM * km * JAM_FRACTION, free: FREE_DENSITY_PER_KM * km * (1 - JAM_FRACTION) };
    });
    const total = counts.reduce((s, c) => s + c.jam + c.free, 0);
    const k = total > maxAgents ? maxAgents / total : 1;
    this.edges.forEach((e, ei) => {
      const zones: [number, number, number][] = e.flow ? [[carCount(counts[ei].free * k, ei * 2), 0, e.length]] : [
        [carCount(counts[ei].jam * k, ei * 2), e.jamStart, JAM_FRACTION * e.length],
        [carCount(counts[ei].free * k, ei * 2 + 1), e.jamStart + JAM_FRACTION * e.length, (1 - JAM_FRACTION) * e.length],
      ];
      const lanes: { id: string; kind: VehicleKind; d: number }[][] = Array.from({ length: e.lanes }, () => []);
      let seq = 0;
      for (const [n, start, span] of zones) {
        for (let i = 0; i < n; i++) {
          const id = `car-${ei}-${seq++}`;
          lanes[i % e.lanes].push({ id, kind: vehicleKind(id, e.flow ? VM1_2022.all : VM1_2022.interstate), d: (start + ((i + 0.5) / n) * span) % e.length });
        }
      }
      const mine: CarAgent[] = [];
      lanes.forEach((list, lane) => {
        list.sort((x, y) => x.d - y.d);
        const kept: typeof list = [];
        for (const c of list) {
          const prev = kept[kept.length - 1];
          const first = kept[0];
          const len = VEHICLE_DIMS_M[c.kind].length;
          if (prev && c.d - prev.d < (len + VEHICLE_DIMS_M[prev.kind].length) / 2 + IDM_S0_M) continue;
          if (first && first !== prev && e.length - c.d + first.d < (len + VEHICLE_DIMS_M[first.kind].length) / 2 + IDM_S0_M) continue;
          if (!prev && len + IDM_S0_M > e.length) continue;
          kept.push(c);
        }
        for (const c of kept) {
          if (this.agents.length >= maxAgents) return;
          const p = positionAt(e, c.d);
          const lat = laneLat(lane, e.lanes, e.laneW) + e.latBase;
          const idm = IDM[c.kind];
          const v0f = idm.v0Lo + (idm.v0Hi - idm.v0Lo) * unitHash(seq * 7919 + c.d * 1000 + lane);
          const a: CarAgent = { id: c.id, edgeIndex: ei, offsetDistance: c.d, speed: speedAt(e, c.d) * v0f, kind: c.kind, lane, fromLane: lane, lat, v0f, lcWait: unitHash(c.d * 31 + ei) * 2, acc: 0, ...p, position: shift(p.position, p.bearing, lat) };
          this.agents.push(a);
          mine.push(a);
        }
      });
      this.byEdge[ei] = mine;
    });
  }

  /**
   * Keep vehicles that were already on screen: every edge whose key, length and lane count match an edge of `prev`
   * takes over prev's vehicles (position, speed, lane) instead of fresh spawns, so a pan or zoom no longer makes
   * vehicles vanish and reappear elsewhere. Fresh spawns on new edges are trimmed first to stay within the cap.
   * Returns how many vehicles were carried over.
   */
  adopt(prev: TrafficSim): number {
    const prevByKey = new Map<string, number>();
    prev.edges.forEach((e, i) => e.key && prevByKey.set(e.key, i));
    const kept = new Set<number>();
    let carried = 0;
    this.edges.forEach((e, ei) => {
      const pi = e.key ? prevByKey.get(e.key) : undefined;
      if (pi === undefined) return;
      const pe = prev.edges[pi];
      if (Math.abs(pe.length - e.length) > 1 || pe.lanes !== e.lanes) return;
      this.byEdge[ei] = (prev.byEdge[pi] ?? []).map((a) => Object.assign(a, { edgeIndex: ei }));
      carried += this.byEdge[ei].length;
      kept.add(ei);
    });
    let room = this.maxAgents - carried;
    this.agents.length = 0;
    this.edges.forEach((_, ei) => {
      if (kept.has(ei)) { this.agents.push(...this.byEdge[ei]); return; }
      const fresh = (this.byEdge[ei] ?? []).slice(0, Math.max(0, room));
      room -= fresh.length;
      this.byEdge[ei] = fresh;
      this.agents.push(...fresh);
    });
    return carried;
  }

  /** Swap in fresh TomTom flow per edge (same order as the constructor lines) without respawning cars; returns how many edges changed speed. */
  updateFlows(flows: readonly (LineFlow | undefined)[]): number {
    let changed = 0;
    this.edges.forEach((e, i) => {
      const f = flows[i];
      if (!f || !e.flow || e.local) return;
      const speedMs = flowSpeedMs(f);
      if (speedMs !== e.flow.speedMs) changed++;
      e.flow = { speedMs, densityPerKm: flowDensityPerKm(f) };
    });
    return changed;
  }

  /** Vehicles occupying each lane, sorted by distance; a vehicle crossing over counts in both lanes. */
  private laneLists(ei: number): CarAgent[][] {
    const lists: CarAgent[][] = Array.from({ length: this.edges[ei].lanes }, () => []);
    for (const a of this.byEdge[ei] ?? []) {
      lists[a.lane ?? 0].push(a);
      if (a.fromLane !== undefined && a.fromLane !== a.lane) lists[a.fromLane].push(a);
    }
    for (const l of lists) l.sort((x, y) => x.offsetDistance - y.offsetDistance);
    return lists;
  }

  /** Leader of `a` in `list` (sorted): nearest other vehicle ahead on the ring; null when alone. */
  private static leaderIn(list: CarAgent[], a: CarAgent, len: number): { car: CarAgent; gap: number } | null {
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].offsetDistance <= a.offsetDistance) lo = m + 1; else hi = m; }
    for (let k = 0; k < list.length; k++) {
      const c = list[(lo + k) % list.length];
      if (c === a) continue;
      const d = ahead(a.offsetDistance, c.offsetDistance, len) || len;
      return { car: c, gap: d - (vehicleLength(a) + vehicleLength(c)) / 2 };
    }
    return null;
  }

  /** Follower of `a` in `list` (sorted): nearest other vehicle behind on the ring; null when alone. */
  private static followerIn(list: CarAgent[], a: CarAgent, len: number): { car: CarAgent; gap: number } | null {
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].offsetDistance < a.offsetDistance) lo = m + 1; else hi = m; }
    for (let k = 1; k <= list.length; k++) {
      const c = list[(lo - k + list.length * 2) % list.length];
      if (c === a) continue;
      const d = ahead(c.offsetDistance, a.offsetDistance, len) || len;
      return { car: c, gap: d - (vehicleLength(a) + vehicleLength(c)) / 2 };
    }
    return null;
  }

  private v0(a: CarAgent): number {
    const e = this.edges[a.edgeIndex];
    return speedAt(e, a.offsetDistance) * (a.v0f ?? 1);
  }

  private accBehind(me: CarAgent, lead: { car: CarAgent; gap: number } | null): number {
    return idmAccel(me.kind, me.speed, this.v0(me), lead ? lead.gap : Infinity, lead ? lead.car.speed : 0);
  }

  private step(h: number): void {
    this.edges.forEach((e, ei) => {
      const mine = this.byEdge[ei];
      if (!mine?.length) return;
      const len = e.length;
      let lists = this.laneLists(ei);
      for (const a of mine) {
        const lane = a.lane ?? 0;
        const leadOwn = TrafficSim.leaderIn(lists[lane], a, len);
        let acc = this.accBehind(a, leadOwn);
        if (a.fromLane !== undefined && a.fromLane !== lane) acc = Math.min(acc, this.accBehind(a, TrafficSim.leaderIn(lists[a.fromLane], a, len)));
        a.lcWait = (a.lcWait ?? 0) - h;
        if (a.lcWait <= 0 && a.fromLane === lane && e.lanes > 1) {
          a.lcWait = 1;
          const follOwn = TrafficSim.followerIn(lists[lane], a, len);
          const follNowAcc = follOwn ? this.accBehind(follOwn.car, { car: a, gap: follOwn.gap }) : 0;
          const follAfterAcc = follOwn ? this.accBehind(follOwn.car, leadOwn && leadOwn.car !== follOwn.car ? { car: leadOwn.car, gap: follOwn.gap + vehicleLength(a) + leadOwn.gap } : null) : 0;
          let best = -1, bestGain = 0;
          for (const t of [lane + 1, lane - 1]) {
            if (t < 0 || t >= e.lanes) continue;
            const L = TrafficSim.leaderIn(lists[t], a, len);
            const F = TrafficSim.followerIn(lists[t], a, len);
            if ((L && L.gap < IDM_S0_M) || (F && F.gap < IDM_S0_M)) continue;
            const fNew = F ? this.accBehind(F.car, { car: a, gap: F.gap }) : 0;
            if (fNew < -MOBIL.bSafe) continue;
            const fOld = F ? this.accBehind(F.car, L && L.car !== F.car ? { car: L.car, gap: F.gap + vehicleLength(a) + L.gap } : null) : 0;
            const meNew = this.accBehind(a, L);
            const bias = t > lane ? MOBIL.keepRight : -MOBIL.keepRight;
            const gain = meNew - acc + MOBIL.p * (fNew - fOld + follAfterAcc - follNowAcc) - MOBIL.aThr - bias;
            if (gain > bestGain) { bestGain = gain; best = t; }
          }
          if (best >= 0) {
            a.fromLane = lane;
            a.lane = best;
            a.lcWait = 4;
            lists = this.laneLists(ei);
            acc = Math.min(acc, this.accBehind(a, TrafficSim.leaderIn(lists[best], a, len)));
          }
        }
        a.acc = acc;
      }
      for (const a of mine) {
        const v1 = Math.max(0, a.speed + (a.acc ?? 0) * h);
        let d = a.offsetDistance + ((a.speed + v1) / 2) * h;
        if (d >= len) d %= len;
        a.offsetDistance = d;
        a.speed = v1;
        const target = laneLat(a.lane ?? 0, e.lanes, e.laneW) + e.latBase;
        const lat = a.lat ?? target;
        const dl = target - lat;
        a.lat = Math.abs(dl) <= LANE_CHANGE_MS * h ? target : lat + Math.sign(dl) * LANE_CHANGE_MS * h;
        if (a.lat === target) a.fromLane = a.lane;
      }
      // Hard guarantee: no bumper closer than MIN_GAP_M to the vehicle ahead in any lane it occupies.
      lists = this.laneLists(ei);
      for (const list of lists) {
        const n = list.length;
        if (n < 2) continue;
        let top = 0, topGap = -Infinity;
        for (let i = 0; i < n; i++) {
          const g = ahead(list[i].offsetDistance, list[(i + 1) % n].offsetDistance, len);
          if (g > topGap) { topGap = g; top = i; }
        }
        for (let k = 1; k < n; k++) {
          const lead = list[(top - k + 1 + n) % n];
          const f = list[(top - k + n) % n];
          const need = (vehicleLength(f) + vehicleLength(lead)) / 2 + MIN_GAP_M;
          if (ahead(f.offsetDistance, lead.offsetDistance, len) < need) {
            f.offsetDistance = (((lead.offsetDistance - need) % len) + len) % len;
            f.speed = Math.min(f.speed, lead.speed);
          }
        }
      }
    });
  }

  /** Advance every agent by `deltaMs` in ≤ 0.1 s IDM/MOBIL steps; agents wrap to the start of their line. */
  tick(deltaMs: number): CarAgent[] {
    let left = Math.max(0, deltaMs) / 1000;
    while (left > 1e-9) {
      const h = Math.min(SUBSTEP_S, left);
      this.step(h);
      left -= h;
    }
    for (const a of this.agents) {
      const e = this.edges[a.edgeIndex];
      const p = positionAt(e, a.offsetDistance);
      const lat = a.lat ?? 0;
      const tgt = laneLat(a.lane ?? 0, e.lanes, e.laneW) + e.latBase;
      const latV = lat === tgt ? 0 : Math.sign(tgt - lat) * LANE_CHANGE_MS;
      a.bearing = p.bearing + (a.speed > 1 ? (Math.atan2(latV, a.speed) * 180) / Math.PI : 0);
      a.position = shift(p.position, p.bearing, lat);
      a.elevM = p.elevM;
    }
    return this.agents;
  }
}

/** Cars under 10 m/s (36 km/h) are drawn red. */
export const SLOW_MS = 10;
/** Per-car text labels only above this zoom, within this distance of the map centre, nearest first, at most this many. */
export const LABEL_MIN_ZOOM = 15.5;
export const LABEL_MAX_DIST_M = 500;
export const MAX_CAR_LABELS = 50;

export const msToMph = (ms: number): number => ms * 2.2369362920544;

export type CarStatus = { label: 'Stopped' | 'Jammed' | 'Slow' | 'Free-flow'; color: string };

/** Stopped ≤ 5 mph, Jammed < 30 mph, Slow < 55 mph, else Free-flow. */
export function carStatus(a: Pick<CarAgent, 'speed'>): CarStatus {
  const mph = msToMph(a.speed);
  if (mph <= 5) return { label: 'Stopped', color: '#ef4444' };
  if (mph < 30) return { label: 'Jammed', color: '#f97316' };
  if (mph < 55) return { label: 'Slow', color: '#eab308' };
  return { label: 'Free-flow', color: '#22c55e' };
}

export function carLabel(a: Pick<CarAgent, 'id' | 'speed'>): string {
  return `SIM ${a.id} | ${msToMph(a.speed).toFixed(1)} mph`;
}

/** The cars to label this frame: none at zoom ≤ 15.5, else the nearest `max` within 500 m of `center`. */
export function labelCandidates(cars: readonly CarAgent[], center: LngLat, zoom: number, max = MAX_CAR_LABELS): CarAgent[] {
  if (zoom <= LABEL_MIN_ZOOM) return [];
  const near: [number, CarAgent][] = [];
  for (const c of cars) {
    const d = haversineM(c.position, center);
    if (d < LABEL_MAX_DIST_M) near.push([d, c]);
  }
  return near.sort((a, b) => a[0] - b[0]).slice(0, max).map(([, c]) => c);
}
