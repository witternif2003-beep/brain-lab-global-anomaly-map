import type { Droplets } from './droplets';

/** Liquid water blue, see-through (alpha 150 of 255), drawn near-unlit so it stays blue against a bright overcast sky
 * (a low-alpha pale tint rendered as dark grey specks on iPhone). Artistic: water is nearly colourless at drop size. Snow stays white. */
/** User requests 2026-11-29: 5% darker twice ([64,164,236] -> [61,156,224] -> [58,148,213]) and 40% more transparent (alpha 150 -> 90). */
export const WATER_RGBA = [58, 148, 213, 90] as const;
const GLINT_RGBA = [235, 248, 255, 245] as const;
const SNOW_RGBA = [235, 240, 250, 220] as const;

/** Sun-shower glint: each drop flashes towards white at its own rate (visual effect only, not measured). */
export function sparkle(d: Pick<Droplets, 'n' | 'speed' | 'phase' | 'snow'>, t: number, out: Uint8Array) {
  for (let i = 0; i < d.n; i++) {
    const g = Math.max(0, Math.sin(t * (2 + d.speed[i]) + d.phase[i] * 6.283)) ** 8;
    const base = d.snow[i] ? SNOW_RGBA : WATER_RGBA;
    const j = i * 4;
    for (let k = 0; k < 4; k++) out[j + k] = base[k] + (GLINT_RGBA[k] - base[k]) * g;
  }
}
