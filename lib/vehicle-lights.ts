import { carMesh, type CarMesh } from './car-mesh';
import { subsolarPoint, sunAltitudeDeg } from './terminator/solar';
import { VEHICLE_DIMS_M, type VehicleKind } from './vehicle-meshes';

/**
 * Night lights for the SIMULATED vehicles: bright head and tail lamps plus a translucent low-beam patch on the road.
 * "Night" = sun centre below −0.833° (the standard sunset/sunrise altitude: refraction + solar radius), from the same
 * solar formulas as the day/night terminator (lib/terminator/solar.ts). The beam size is artistic, not a photometric model.
 */
export const SUNSET_ALT_DEG = -0.833;
export function isNight(date: Date, lng: number, lat: number): boolean {
  return sunAltitudeDeg(subsolarPoint(date), lng, lat) < SUNSET_ALT_DEG;
}

type V3 = [number, number, number];
const HEAD: V3 = [1, 0.97, 0.86];
/**
 * Headlight gain ×2 (user request 2026-11-29: +100%). Unlit lamp faces are already at display white, so the doubling is
 * applied to what can still grow: lamp face area ×2 (each side ×√2) and the beam pool's opacity and far colour ×2 (clamped).
 */
export const HEADLIGHT_GAIN = 2;
const S = Math.sqrt(HEADLIGHT_GAIN);
export const BEAM_ALPHA = Math.min(255, 70 * HEADLIGHT_GAIN);
const clamp1 = (v: V3): V3 => v.map((x) => Math.min(1, x)) as V3;
const TAIL: V3 = [1, 0.08, 0.06];
const box = (z0: number, z1: number, xHalf: number, y0: number, y1: number, color: V3, cx: number) => ({ z0, z1, bottom: [xHalf, y0, y1] as V3, top: [xHalf, y0, y1] as V3, color, cx });
const LAMP_Z: Record<VehicleKind, { head: number; tail: number }> = { car: { head: 0.6, tail: 0.62 }, 'ford-f150': { head: 1.0, tail: 1.05 }, 'mercedes-e': { head: 0.72, tail: 0.8 }, 'porsche-911': { head: 0.58, tail: 0.75 }, fedex: { head: 0.9, tail: 1.0 }, bus: { head: 0.6, tail: 0.8 }, truck: { head: 0.7, tail: 0.9 }, semi: { head: 0.8, tail: 1.0 } };

/** Head and tail lamp boxes, a few cm proud of the body, drawn unlit (full brightness). */
export function nightLampMesh(kind: VehicleKind): CarMesh {
  const { length, width } = VEHICLE_DIMS_M[kind];
  const L = length / 2, W = width / 2, z = LAMP_Z[kind];
  return carMesh([-1, 1].flatMap((s) => [box(z.head, z.head + 0.2 * S, 0.2 * S, L, L + 0.04, HEAD, s * (W - 0.32)), box(z.tail, z.tail + 0.18, 0.2, -L - 0.04, -L, TAIL, s * (W - 0.3))]));
}

/** Low-beam light pool: a flat trapezoid on the road from the bumper, `reach` m ahead, widening to ~1.6× the vehicle. */
export function beamMesh(kind: VehicleKind, reach = 28): CarMesh {
  const { length, width } = VEHICLE_DIMS_M[kind];
  const y0 = length / 2 + 0.3, y1 = y0 + reach, w0 = width / 2 - 0.2, w1 = width * 0.8, z = 0.06;
  const quad: V3[] = [[-w0, y0, z], [w0, y0, z], [w1, y1, z], [-w1, y1, z]];
  const pos: number[] = [], col: number[] = [];
  for (const i of [0, 1, 2, 0, 2, 3]) {
    pos.push(...quad[i]);
    const far = i >= 2;
    col.push(...(far ? clamp1([0.55 * HEADLIGHT_GAIN, 0.52 * HEADLIGHT_GAIN, 0.42 * HEADLIGHT_GAIN]) : HEAD));
  }
  const nor = new Float32Array(pos.length);
  for (let i = 2; i < nor.length; i += 3) nor[i] = 1;
  return { positions: { value: new Float32Array(pos), size: 3 }, normals: { value: nor, size: 3 }, colors: { value: new Float32Array(col), size: 3 } };
}
