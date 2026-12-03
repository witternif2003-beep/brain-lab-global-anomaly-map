import { test } from "node:test";
import assert from "node:assert/strict";
import { horizonLod, MAPLIBRE_DEFAULT_LOD } from "../../lib/map/horizon-lod";
import { skyFor } from "../../lib/ga-sky";

test("horizonLod: desktop keeps distant tiles sharp, phones load fewer tiles than MapLibre's default", () => {
  const d = horizonLod(false);
  assert.ok(d.levels < MAPLIBRE_DEFAULT_LOD.levels && d.ratio > MAPLIBRE_DEFAULT_LOD.ratio);
  const p = horizonLod(true);
  assert.ok(p.levels >= MAPLIBRE_DEFAULT_LOD.levels && p.ratio < MAPLIBRE_DEFAULT_LOD.ratio);
});

test("horizonLod steps down after a GPU crash", () => {
  assert.deepEqual(horizonLod(false, 1), { ...MAPLIBRE_DEFAULT_LOD });
  assert.ok(horizonLod(true, 1).ratio < horizonLod(true).ratio);
});

test("sky keeps fog at the horizon and atmosphere at maximum", () => {
  for (const elev of [-20, -5, 2, 30]) {
    const s = skyFor(elev) as Record<string, unknown>;
    assert.equal(s["fog-ground-blend"], 1);
    assert.equal(s["atmosphere-blend"], 1);
  }
});
