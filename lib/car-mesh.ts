/**
 * Low-poly SIMULATED car for the deck.gl traffic layer: a body plus a cabin with sloped windscreens, instead of a box.
 * Metres, x = right, y = forward, z = up from the road. 4.6 × 1.8 × 1.45 m is a typical mid-size sedan footprint
 * (an estimate, not a measured vehicle).
 */
export const CAR_DIMS_M = { length: 4.6, width: 1.8, height: 1.45 } as const;

type V3 = [number, number, number];
/** Frustum between an axis-aligned bottom rectangle and top rectangle: [xHalf, y0, y1] at z0 and z1. */
interface Block { z0: number; z1: number; bottom: [number, number, number]; top: [number, number, number]; cx?: number; color?: V3 }

const L = CAR_DIMS_M.length / 2, W = CAR_DIMS_M.width / 2;
export const CAR_BLOCKS: Block[] = [
  { z0: 0.18, z1: 0.82, bottom: [W, -L, L], top: [W, -L + 0.08, L - 0.15] },
  { z0: 0.82, z1: CAR_DIMS_M.height, bottom: [W - 0.08, -L + 0.75, L - 1.25], top: [W - 0.2, -L + 1.15, L - 2.0] },
];

const GLASS: V3 = [0.1, 0.12, 0.15];
const TYRE: V3 = [0.06, 0.06, 0.07];
const HEADLAMP: V3 = [0.95, 0.94, 0.86];
const wheel = (cx: number, cy: number): Block => ({ z0: 0, z1: 0.62, bottom: [0.1, cy - 0.31, cy + 0.31], top: [0.1, cy - 0.31, cy + 0.31], cx, color: TYRE });
/** Glass cabin, tyres and headlamps drawn in their own colours (not tinted by the paint). Cabin sits 1 cm proud of the body's cabin block. */
export const CAR_DETAIL_BLOCKS: Block[] = [
  { z0: 0.83, z1: CAR_DIMS_M.height - 0.04, bottom: [W - 0.07, -L + 0.76, L - 1.24], top: [W - 0.19, -L + 1.16, L - 2.01], color: GLASS },
  ...[-1, 1].flatMap((sx) => [wheel(sx * (W - 0.08), -L + 0.85), wheel(sx * (W - 0.08), L - 0.85)]),
  ...[-1, 1].map((sx): Block => ({ z0: 0.6, z1: 0.75, bottom: [0.2, L - 0.02, L + 0.01], top: [0.2, L - 0.02, L + 0.01], cx: sx * (W - 0.35), color: HEADLAMP })),
];
/** Tail lamps, coloured per car by the layer (brighter red while braking/slow). */
export const CAR_LAMP_BLOCKS: Block[] = [-1, 1].map((sx) => ({ z0: 0.62, z1: 0.78, bottom: [0.22, -L - 0.01, -L + 0.02], top: [0.22, -L - 0.01, -L + 0.02], cx: sx * (W - 0.3) }));

/** Common factory paint colours (artistic palette, not measured per vehicle). */
export const CAR_PAINTS: [number, number, number][] = [
  [236, 236, 232], [242, 242, 240], [22, 23, 26], [30, 31, 35], [128, 131, 136], [176, 179, 182], [96, 100, 106], [26, 54, 104], [44, 84, 140], [150, 22, 26], [92, 18, 24], [180, 170, 150], [52, 70, 52],
];
/** Stable paint per car id (FNV-1a hash). */
export function carPaint(id: string): [number, number, number] {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return CAR_PAINTS[h % CAR_PAINTS.length];
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

export interface CarMesh { [attribute: string]: { value: Float32Array; size: 3 }; positions: { value: Float32Array; size: 3 }; normals: { value: Float32Array; size: 3 }; colors: { value: Float32Array; size: 3 } }

/** Non-indexed triangle list with flat, outward face normals (12 triangles per block). */
export function carMesh(blocks: Block[] = CAR_BLOCKS): CarMesh {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  for (const b of blocks) {
    const cx = b.cx ?? 0, rgb = b.color ?? [1, 1, 1];
    const c = (r: [number, number, number], z: number): V3[] => [[cx - r[0], r[1], z], [cx + r[0], r[1], z], [cx + r[0], r[2], z], [cx - r[0], r[2], z]];
    const lo = c(b.bottom, b.z0), hi = c(b.top, b.z1);
    const centre: V3 = [cx, (b.bottom[1] + b.bottom[2] + b.top[1] + b.top[2]) / 4, (b.z0 + b.z1) / 2];
    const quads: V3[][] = [lo, hi, ...[0, 1, 2, 3].map((i) => [lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]])];
    for (const q of quads) {
      let n = unit(cross(sub(q[1], q[0]), sub(q[2], q[0])));
      const mid: V3 = [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2, (q[0][2] + q[2][2]) / 2];
      const quad = dot(n, sub(mid, centre)) < 0 ? ((n = [-n[0], -n[1], -n[2]]), [q[0], q[3], q[2], q[1]]) : q;
      for (const v of [quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]]) {
        pos.push(...v);
        nor.push(...n);
        col.push(...rgb);
      }
    }
  }
  return { positions: { value: new Float32Array(pos), size: 3 }, normals: { value: new Float32Array(nor), size: 3 }, colors: { value: new Float32Array(col), size: 3 } };
}
