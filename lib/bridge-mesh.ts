import type { CarMesh } from './car-mesh';
import { DECK_THICKNESS_M, PARAPET_COLOR, PARAPET_HEIGHT_M, PARAPET_PROUD_M, PARAPET_WIDTH_M, ribbonEdges, type BridgedLine } from './traffic-bridges';
import type { LngLat } from './traffic-sim';

/**
 * One continuous 3D mesh for every OSM bridge deck in view: the deck top follows the profiled deck height
 * (ground + offset, the same absolute heights the SIM vehicles drive at) as a smooth triangle strip, with side faces,
 * a soffit, and a concrete parapet on each edge. Replaces the 2 m flat-topped extrusion slabs, whose tops stepped
 * against each other on slopes (the jagged deck edge). Heights are estimated (see lib/traffic-bridges.ts), not surveyed.
 */
export interface DeckSpan { line: BridgedLine; width: number; color: string }
type V3 = [number, number, number];
const R = 6_371_008.8;
const hex = (c: string): V3 => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as V3;

export function bridgeDeckMesh(spans: DeckSpan[], origin: LngLat): CarMesh {
  const kx = (R * Math.cos((origin[1] * Math.PI) / 180) * Math.PI) / 180, ky = (R * Math.PI) / 180;
  const xy = (c: LngLat): [number, number] => [(c[0] - origin[0]) * kx, (c[1] - origin[1]) * ky];
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const quad = (a: V3, b: V3, c: V3, d: V3, color: V3, out: V3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((x) => x / len) as V3;
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = n.map((x) => -x) as V3;
    for (const p of [a, b, c, a, c, d]) { pos.push(...p); nor.push(...n); col.push(...color); }
  };
  const UP: V3 = [0, 0, 1], DOWN: V3 = [0, 0, -1];
  const wall: V3 = hex(PARAPET_COLOR);
  for (const { line, width, color } of spans) {
    const { coords, ground, offsets } = line;
    if (coords.length < 2) continue;
    const z = coords.map((_, i) => ground[i] + offsets[i]);
    const deck = hex(color);
    const side: V3 = deck.map((x) => x * 0.8) as V3;
    const { left, right } = ribbonEdges(coords, width);
    const outer = ribbonEdges(coords, width + 2 * PARAPET_PROUD_M);
    const inner = ribbonEdges(coords, Math.max(0.2, width - 2 * PARAPET_WIDTH_M));
    for (let i = 1; i < coords.length; i++) {
      const P = (c: LngLat, h: number): V3 => [...xy(c), h];
      const za = z[i - 1], zb = z[i];
      const L0 = P(left[i - 1], za), L1 = P(left[i], zb), R0 = P(right[i - 1], za), R1 = P(right[i], zb);
      quad(L0, L1, R1, R0, deck, UP);
      const dn = (p: V3): V3 => [p[0], p[1], p[2] - DECK_THICKNESS_M];
      quad(dn(L0), dn(L1), dn(R1), dn(R0), side, DOWN);
      const lOut: V3 = [L0[0] - R0[0], L0[1] - R0[1], 0], rOut: V3 = [-lOut[0], -lOut[1], 0];
      quad(L0, L1, dn(L1), dn(L0), side, lOut);
      quad(R0, R1, dn(R1), dn(R0), side, rOut);
      for (const [o, n, out] of [[outer.left, inner.left, lOut], [outer.right, inner.right, rOut]] as const) {
        const up = (c: LngLat, h: number) => P(c, h + PARAPET_HEIGHT_M);
        const O0 = P(o[i - 1], za - DECK_THICKNESS_M), O1 = P(o[i], zb - DECK_THICKNESS_M);
        quad(up(o[i - 1], za), up(o[i], zb), up(n[i], zb), up(n[i - 1], za), wall, UP);
        quad(up(o[i - 1], za), up(o[i], zb), O1, O0, wall.map((x) => x * 0.85) as V3, out);
        quad(up(n[i - 1], za), up(n[i], zb), P(n[i], zb), P(n[i - 1], za), wall.map((x) => x * 0.9) as V3, [-out[0], -out[1], 0]);
      }
    }
  }
  return { positions: { value: new Float32Array(pos), size: 3 }, normals: { value: new Float32Array(nor), size: 3 }, colors: { value: new Float32Array(col), size: 3 } };
}
