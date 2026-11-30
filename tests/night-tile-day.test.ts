import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskTileToNight, tileFullyDay } from '../lib/terminator/night-mask';
import { subsolarPoint } from '../lib/terminator/solar';

/** Brute force: does masking leave every pixel transparent? */
function allTransparent(z: number, x: number, y: number, sun: ReturnType<typeof subsolarPoint>, size = 64): boolean {
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  maskTileToNight(px, size, z, x, y, sun, 'overlay');
  for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) return false;
  return true;
}

test('tileFullyDay is only true for tiles that masking would make fully transparent', () => {
  const noonAtlanta = subsolarPoint(new Date('2026-11-30T17:30:00Z'));
  const nightAtlanta = subsolarPoint(new Date('2026-12-01T05:00:00Z'));
  // z16 tile over downtown Atlanta.
  const [x, y] = [17171, 26277];
  assert.equal(tileFullyDay(16, x, y, noonAtlanta), true);
  assert.equal(tileFullyDay(16, x, y, nightAtlanta), false);
  let checked = 0;
  for (const sun of [noonAtlanta, nightAtlanta, subsolarPoint(new Date('2026-11-30T22:45:00Z'))]) {
    for (let z = 2; z <= 8; z += 3) {
      const n = 2 ** z;
      for (let tx = 0; tx < n; tx += Math.max(1, n / 8)) for (let ty = 0; ty < n; ty += Math.max(1, n / 8)) {
        if (tileFullyDay(z, tx, ty, sun)) { assert.ok(allTransparent(z, tx, ty, sun), `z${z}/${tx}/${ty}`); checked++; }
      }
    }
  }
  assert.ok(checked > 20);
});
