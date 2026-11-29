import { CAR_BLOCKS, CAR_DETAIL_BLOCKS, carMesh, type CarMesh } from './car-mesh';

/**
 * Low-poly SIMULATED vehicle shapes by kind. Widths of the bus, truck and rig are the 102 in (2.59 m) federal limit
 * (23 CFR 658.15, ecfr.gov, read 2026-11-29) and the trailer is 53 ft (16.15 m), the longest semitrailer 23 CFR 658.13 notes
 * may run without a permit; every other length and height is a typical-vehicle estimate, not a measured vehicle.
 */
export type VehicleKind = 'car' | 'bus' | 'truck' | 'semi';
export const VEHICLE_KINDS: VehicleKind[] = ['car', 'bus', 'truck', 'semi'];
const FT = 0.3048;
export const VEHICLE_DIMS_M: Record<VehicleKind, { length: number; width: number; height: number }> = {
  car: { length: 4.6, width: 1.8, height: 1.45 },
  bus: { length: 40 * FT, width: 102 / 12 * FT, height: 3.2 },
  truck: { length: 8.5, width: 102 / 12 * FT, height: 3.6 },
  semi: { length: 6.4 + 53 * FT, width: 102 / 12 * FT, height: 13.5 * FT },
};

type V3 = [number, number, number];
type Block = { z0: number; z1: number; bottom: [number, number, number]; top: [number, number, number]; cx?: number; color?: V3 };
const box = (z0: number, z1: number, xHalf: number, y0: number, y1: number, color?: V3, cx?: number): Block => ({ z0, z1, bottom: [xHalf, y0, y1], top: [xHalf, y0, y1], ...(color ? { color } : {}), ...(cx !== undefined ? { cx } : {}) });
const GLASS: V3 = [0.1, 0.12, 0.15], TYRE: V3 = [0.06, 0.06, 0.07], LAMP: V3 = [0.95, 0.94, 0.86], TAIL: V3 = [0.55, 0.06, 0.06], TRAILER: V3 = [0.9, 0.9, 0.88], STEEL: V3 = [0.25, 0.26, 0.28];
const wheels = (halfW: number, ys: number[], r = 0.5): Block[] => ys.flatMap((y) => [-1, 1].map((s) => box(0, 2 * r, 0.15, y - r, y + r, TYRE, s * (halfW - 0.15))));
const lamps = (halfW: number, y: number, z: number, color: V3): Block[] => [-1, 1].map((s) => box(z, z + 0.18, 0.18, y - 0.015, y + 0.015, color, s * (halfW - 0.3)));

function busBlocks(): { body: Block[]; detail: Block[] } {
  const { length, width, height } = VEHICLE_DIMS_M.bus; const L = length / 2, W = width / 2;
  return {
    body: [box(0.35, height, W, -L, L)],
    detail: [box(1.25, 2.35, W + 0.01, -L + 1.2, L - 0.4, GLASS), box(0.6, 2.4, W - 0.1, L - 0.01, L + 0.01, GLASS), ...wheels(W, [-L + 2.6, L - 2.4]), ...lamps(W, L + 0.02, 0.6, LAMP), ...lamps(W, -L - 0.02, 0.8, TAIL)],
  };
}
function truckBlocks(): { body: Block[]; detail: Block[] } {
  const { length, width, height } = VEHICLE_DIMS_M.truck; const L = length / 2, W = width / 2, cab = 2.3;
  return {
    body: [box(0.45, 2.7, W - 0.05, L - cab, L)],
    detail: [box(0.9, height, W, -L, L - cab - 0.15, TRAILER), box(1.6, 2.5, W - 0.04, L - 0.01, L + 0.01, GLASS), box(0.45, 0.9, W - 0.2, -L, L - cab, STEEL), ...wheels(W, [-L + 1.4, L - 1.2]), ...lamps(W, L + 0.02, 0.7, LAMP), ...lamps(W, -L - 0.02, 0.9, TAIL)],
  };
}
function semiBlocks(): { body: Block[]; detail: Block[] } {
  const { length, width, height } = VEHICLE_DIMS_M.semi; const L = length / 2, W = width / 2, tractor = 6.4, trailer = 53 * FT, hood = 1.8;
  const tf = L, tr = L - tractor;
  return {
    body: [box(0.5, 1.9, W - 0.2, tf - hood, tf), box(0.5, 3.4, W - 0.05, tf - hood - 2.3, tf - hood), box(3.4, 3.8, W - 0.15, tf - hood - 2.3, tf - hood - 0.6)],
    detail: [box(1.3, height, W, -L, -L + trailer, TRAILER), box(1.0, 1.3, W - 0.3, -L, tr + 1.2, STEEL), box(2.2, 3.1, W - 0.03, tf - hood - 0.01, tf - hood + 0.01, GLASS), ...wheels(W, [tf - 1.1, tr + 1.9, tr + 0.7, -L + 2.3, -L + 1.1]), ...lamps(W, tf + 0.02, 0.8, LAMP), ...lamps(W, -L - 0.02, 1.0, TAIL)],
  };
}

export interface VehicleMeshes { body: CarMesh; detail: CarMesh }
export function vehicleMeshes(kind: VehicleKind): VehicleMeshes {
  if (kind === 'car') return { body: carMesh(CAR_BLOCKS), detail: carMesh(CAR_DETAIL_BLOCKS) };
  const b = kind === 'bus' ? busBlocks() : kind === 'truck' ? truckBlocks() : semiBlocks();
  return { body: carMesh(b.body), detail: carMesh(b.detail) };
}

/**
 * Share of vehicle-miles by type, FHWA Highway Statistics 2022 Table VM-1 (fhwa.dot.gov/policyinformation/statistics/2022/vm1.cfm,
 * archived copy read 2026-11-29): light-duty vehicles + motorcycles = car, buses = bus, single-unit trucks = truck, combination
 * trucks = semi. Interstate = rural + urban Interstate rows; all roads = "Total Rural and Urban". Millions of vehicle-miles.
 */
export const VM1_2022 = {
  interstate: { car: 148_757 + 1_164 + 50_143 + 378_935 + 2_842 + 104_686, bus: 1_601 + 2_624, truck: 11_677 + 20_397, semi: 61_652 + 49_710 },
  all: { car: 2_137_805 + 23_765 + 684_859, bus: 18_490, truck: 136_224, semi: 195_049 },
} as const;

/** Deterministic kind for a vehicle id: a hash in [0, 1) walked through the VM-1 shares (miles share used as the on-road mix). */
export function vehicleKind(id: string, mix: Record<VehicleKind, number> = VM1_2022.all): VehicleKind {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  const total = VEHICLE_KINDS.reduce((s, k) => s + mix[k], 0);
  let u = (h / 2 ** 32) * total;
  for (const k of VEHICLE_KINDS) if ((u -= mix[k]) < 0) return k;
  return 'car';
}
