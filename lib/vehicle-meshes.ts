import { CAR_BLOCKS, CAR_DETAIL_BLOCKS, CAR_LAMP_BLOCKS, carMesh, type CarMesh } from './car-mesh';

/**
 * Low-poly SIMULATED vehicle shapes by kind. Widths of the bus, truck and rig are the 102 in (2.59 m) federal limit
 * (23 CFR 658.15, ecfr.gov, read 2026-11-29) and the trailer is 53 ft (16.15 m), the longest semitrailer 23 CFR 658.13 notes
 * may run without a permit; every other bus/truck/rig length and height is a typical-vehicle estimate, not a measured vehicle.
 * Model shapes use published overall dimensions (Wikipedia infoboxes, read 2026-12-03): Ford F-150 (14th gen) SuperCrew
 * 231.7 × 79.9 × 75.6 in, 145.4 in wheelbase (shortest SuperCrew); Mercedes-Benz E-Class W214 4,949 × 1,880 × 1,480 mm,
 * 2,961 mm wheelbase; Porsche 911 (992) 4,519 × 1,852 × 1,289 mm (low end of the 992 range), 2,450 mm wheelbase; FedEx
 * truck = BrightDrop Zevo 600 (FedEx ordered 500 EV600s) 290 × 106.2 (with mirrors) × 108.79 in, 183.5 in wheelbase.
 * Overhang, cab and glass splits inside those boxes are estimates.
 */
export type VehicleKind = 'car' | 'ford-f150' | 'mercedes-e' | 'porsche-911' | 'fedex' | 'bus' | 'truck' | 'semi';
export const VEHICLE_KINDS: VehicleKind[] = ['car', 'ford-f150', 'mercedes-e', 'porsche-911', 'fedex', 'bus', 'truck', 'semi'];
/** Kinds drawn from the VM-1 light-duty + motorcycle pool; they use car IDM parameters and car-style tail lamps. */
export const LIGHT_KINDS: VehicleKind[] = ['car', 'ford-f150', 'mercedes-e', 'porsche-911', 'fedex'];
const FT = 0.3048, IN = 0.0254;
export const VEHICLE_DIMS_M: Record<VehicleKind, { length: number; width: number; height: number }> = {
  car: { length: 4.6, width: 1.8, height: 1.45 },
  'ford-f150': { length: 231.7 * IN, width: 79.9 * IN, height: 75.6 * IN },
  'mercedes-e': { length: 4.949, width: 1.88, height: 1.48 },
  'porsche-911': { length: 4.519, width: 1.852, height: 1.289 },
  fedex: { length: 290 * IN, width: 106.2 * IN, height: 108.79 * IN },
  bus: { length: 40 * FT, width: 102 / 12 * FT, height: 3.2 },
  truck: { length: 8.5, width: 102 / 12 * FT, height: 3.6 },
  semi: { length: 6.4 + 53 * FT, width: 102 / 12 * FT, height: 13.5 * FT },
};
export const WHEELBASE_M = { 'ford-f150': 145.4 * IN, 'mercedes-e': 2.961, 'porsche-911': 2.45, fedex: 183.5 * IN } as const;
export const VEHICLE_LABEL: Record<VehicleKind, string> = { car: 'car', 'ford-f150': 'Ford F-150', 'mercedes-e': 'Mercedes-Benz E-Class', 'porsche-911': 'Porsche 911', fedex: 'FedEx truck', bus: 'bus', truck: 'truck', semi: 'big rig' };
export const VEHICLE_PLURAL: Record<VehicleKind, string> = { car: 'cars', 'ford-f150': 'Ford F-150s', 'mercedes-e': 'Mercedes-Benz E-Classes', 'porsche-911': 'Porsche 911s', fedex: 'FedEx trucks', bus: 'buses', truck: 'trucks', semi: 'big rigs' };
export const MIX_SOURCE: Record<VehicleKind, string> = { car: 'FHWA VM-1 2022 mix', 'ford-f150': '2025 U.S. sales share', 'mercedes-e': '2025 U.S. sales share', 'porsche-911': '2025 U.S. sales share', fedex: 'FedEx FY2025 10-K fleet share', bus: 'FHWA VM-1 2022 mix', truck: 'FHWA VM-1 2022 mix', semi: 'FHWA VM-1 2022 mix' };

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

const tyres = (halfW: number, y: number, r: number): Block[] => [-1, 1].map((s) => box(0, 2 * r, 0.12, y - r, y + r, TYRE, s * (halfW - 0.12)));

function f150Blocks(): { body: Block[]; detail: Block[] } {
  const { length, width, height } = VEHICLE_DIMS_M['ford-f150']; const L = length / 2, W = width / 2, r = 0.42;
  const fy = L - 1.0, ry = fy - WHEELBASE_M['ford-f150'], cabF = L - 2.05, cabR = cabF - 2.35;
  return {
    body: [{ z0: 0.5, z1: 1.3, bottom: [W - 0.02, -L, L], top: [W - 0.04, -L, L - 0.1] }, { z0: 1.3, z1: height, bottom: [W - 0.08, cabR, cabF], top: [W - 0.2, cabR + 0.1, cabF - 0.55] }],
    detail: [
      box(1.3, 1.32, W - 0.12, -L + 0.08, cabR - 0.08, STEEL),
      { z0: 1.36, z1: height - 0.04, bottom: [W - 0.07, cabR + 0.02, cabF + 0.01], top: [W - 0.19, cabR + 0.12, cabF - 0.54], color: GLASS },
      box(0.7, 1.2, W - 0.3, L - 0.01, L + 0.01, STEEL), ...tyres(W, fy, r), ...tyres(W, ry, r), ...lamps(W, L + 0.02, 1.0, LAMP),
    ],
  };
}
/** Saloon / coupé: a body to the beltline plus a glass cabin frustum; cab = [bottom rear, bottom front, top rear, top front] measured from the rear bumper. */
function coupeBlocks(kind: 'mercedes-e' | 'porsche-911', o: { r: number; front: number; belt: number; hoodDrop: number; cab: [number, number, number, number] }): { body: Block[]; detail: Block[] } {
  const { length, width, height } = VEHICLE_DIMS_M[kind]; const L = length / 2, W = width / 2;
  const fy = L - o.front, ry = fy - WHEELBASE_M[kind], [b0, b1, t0, t1] = o.cab.map((d) => -L + d);
  return {
    body: [{ z0: 0.18, z1: o.belt, bottom: [W, -L, L], top: [W - 0.04, -L + 0.1, L - o.hoodDrop] }, { z0: o.belt, z1: height, bottom: [W - 0.08, b0, b1], top: [W - 0.22, t0, t1] }],
    detail: [
      { z0: o.belt + 0.01, z1: height - 0.04, bottom: [W - 0.07, b0 + 0.01, b1 + 0.01], top: [W - 0.21, t0 + 0.01, t1 + 0.01], color: GLASS },
      ...tyres(W - 0.02, fy, o.r), ...tyres(W - 0.02, ry, o.r), ...lamps(W, L + 0.01, o.belt - 0.2, LAMP),
    ],
  };
}
function fedexBlocks(): { body: Block[]; detail: Block[] } {
  const { length, width, height } = VEHICLE_DIMS_M.fedex; const L = length / 2, W = width / 2, Wb = W - 0.15, r = 0.4;
  const fy = L - 0.9, ry = fy - WHEELBASE_M.fedex;
  return {
    body: [box(0.4, height, Wb, -L, L - 1.0), { z0: 0.4, z1: 1.35, bottom: [Wb, L - 1.0, L], top: [Wb - 0.05, L - 1.0, L - 0.15] }],
    detail: [
      box(1.4, 2.35, Wb - 0.1, L - 1.01, L - 0.99, GLASS), ...[-1, 1].map((s) => box(1.7, 2.0, 0.075, L - 0.95, L - 0.8, STEEL, s * (W - 0.075))),
      ...tyres(Wb, fy, r), ...tyres(Wb, ry, r), ...lamps(Wb, L + 0.02, 0.9, LAMP), ...lamps(Wb, -L - 0.02, 1.0, TAIL),
    ],
  };
}

/** Public-domain (copyright) FedEx Ground 2016 logo from Wikimedia Commons, rasterised on white; FedEx's trademark. */
export const FEDEX_LOGO_URL = '/vehicles/fedex-ground-logo.png';
export const FEDEX_LOGO_ASPECT = 1024 / 412;
export interface TexturedMesh { [attribute: string]: { value: Float32Array; size: 2 | 3 }; positions: { value: Float32Array; size: 3 }; normals: { value: Float32Array; size: 3 }; texCoords: { value: Float32Array; size: 2 } }
/** Logo decal on both sides of the FedEx box body, 1 cm proud, each reading front-to-back as seen from that side. */
export function fedexLogoMesh(): TexturedMesh {
  const { length, height } = VEHICLE_DIMS_M.fedex; const L = length / 2, x = VEHICLE_DIMS_M.fedex.width / 2 - 0.15 + 0.01;
  const w = 3.4, h = w / FEDEX_LOGO_ASPECT, yc = (-L + (L - 1.0)) / 2, zc = Math.min(height - 0.25 - h / 2, 1.0 + h / 2);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (const s of [1, -1]) {
    const ya = yc - (s * w) / 2, yb = yc + (s * w) / 2;
    const q: [number, number, number, number, number][] = [[s * x, ya, zc - h / 2, 0, 1], [s * x, yb, zc - h / 2, 1, 1], [s * x, yb, zc + h / 2, 1, 0], [s * x, ya, zc + h / 2, 0, 0]];
    for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(q[i][0], q[i][1], q[i][2]); nor.push(s, 0, 0); uv.push(q[i][3], q[i][4]); }
  }
  return { positions: { value: new Float32Array(pos), size: 3 }, normals: { value: new Float32Array(nor), size: 3 }, texCoords: { value: new Float32Array(uv), size: 2 } };
}

/** Tail-lamp boxes for a light-duty kind (the generic car keeps CAR_LAMP_BLOCKS), coloured per vehicle by the layer. */
export function tailLampMesh(kind: VehicleKind): CarMesh {
  if (kind === 'car') return carMesh(CAR_LAMP_BLOCKS);
  const { length, width } = VEHICLE_DIMS_M[kind]; const L = length / 2, W = width / 2 - (kind === 'fedex' ? 0.15 : 0);
  const z = kind === 'ford-f150' ? 1.05 : kind === 'fedex' ? 1.0 : kind === 'porsche-911' ? 0.75 : 0.8;
  return carMesh([-1, 1].map((s) => ({ z0: z, z1: z + 0.16, bottom: [0.22, -L - 0.01, -L + 0.02], top: [0.22, -L - 0.01, -L + 0.02], cx: s * (W - 0.3) })));
}

/** Popup title: every simulated vehicle is tagged SIM; the FedEx truck carries only the tag, per the owner's request. */
export function simVehicleTitle(kind: VehicleKind): string {
  return kind === 'fedex' ? 'SIM FedEx truck' : `SIM ${VEHICLE_LABEL[kind]} (simulated, not a real vehicle)`;
}

export interface VehicleMeshes { body: CarMesh; detail: CarMesh }
export function vehicleMeshes(kind: VehicleKind): VehicleMeshes {
  if (kind === 'car') return { body: carMesh(CAR_BLOCKS), detail: carMesh(CAR_DETAIL_BLOCKS) };
  const b = kind === 'ford-f150' ? f150Blocks()
    : kind === 'mercedes-e' ? coupeBlocks(kind, { r: 0.34, front: 0.88, belt: 0.92, hoodDrop: 0.25, cab: [0.95, 3.4, 1.35, 2.8] })
    : kind === 'porsche-911' ? coupeBlocks(kind, { r: 0.34, front: 0.9, belt: 0.78, hoodDrop: 0.45, cab: [0.55, 2.95, 1.5, 2.45] })
    : kind === 'fedex' ? fedexBlocks() : kind === 'bus' ? busBlocks() : kind === 'truck' ? truckBlocks() : semiBlocks();
  return { body: carMesh(b.body), detail: carMesh(b.detail) };
}

/**
 * Share of vehicle-miles by type, FHWA Highway Statistics 2022 Table VM-1 (fhwa.dot.gov/policyinformation/statistics/2022/vm1.cfm,
 * archived copy read 2026-11-29): light-duty vehicles + motorcycles = car, buses = bus, single-unit trucks = truck, combination
 * trucks = semi. Interstate = rural + urban Interstate rows; all roads = "Total Rural and Urban". Millions of vehicle-miles.
 */
const VM1_2022_CLASSES = {
  interstate: { car: 148_757 + 1_164 + 50_143 + 378_935 + 2_842 + 104_686, bus: 1_601 + 2_624, truck: 11_677 + 20_397, semi: 61_652 + 49_710 },
  all: { car: 2_137_805 + 23_765 + 684_859, bus: 18_490, truck: 136_224, semi: 195_049 },
};
/**
 * Share of the light-duty pool given to each model. Ford F-Series 828,832 (Ford U.S. Q4 2025 sales release, s205.q4cdn.com,
 * read 2026-12-03; all F-Series incl. Super Duty, drawn as the F-150), E-Class 13,575 and 911 11,812 (goodcarbadcar.net 2025,
 * read 2026-12-03), over 16,259,249 U.S. light vehicles sold in 2025 (BEA gap_hist.xlsx Table 6, NSA months summed). FedEx: ~78,000
 * Federal Express + ~95,000 contractor vehicles worldwide (FedEx FY2025 10-K, sec.gov) over 268,755,204 U.S. light-duty + motorcycle
 * registrations (FHWA VM-1 2023): an upper bound, since the fleet count is global and all vehicle types. Sales/fleet share is used as
 * the on-road share (an estimate: it ignores age and miles driven).
 */
export const LIGHT_MODEL_SHARE = {
  'ford-f150': 828_832 / 16_259_249,
  'mercedes-e': 13_575 / 16_259_249,
  'porsche-911': 11_812 / 16_259_249,
  fedex: (78_000 + 95_000) / (197_134_299 + 9_516_910 + 62_103_995),
} as const;
function withModels(m: { car: number; bus: number; truck: number; semi: number }): Record<VehicleKind, number> {
  const out = { ...m } as Record<VehicleKind, number>;
  for (const [k, f] of Object.entries(LIGHT_MODEL_SHARE) as [VehicleKind, number][]) { out[k] = m.car * f; out.car -= out[k]; }
  return out;
}
export const VM1_2022 = { interstate: withModels(VM1_2022_CLASSES.interstate), all: withModels(VM1_2022_CLASSES.all) };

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
