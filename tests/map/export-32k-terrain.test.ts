import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planExport, terrainExportResolution } from '../../lib/map/export-32k';

test('32K terrain: z17 is the finest DEM, ~1 m at Atlanta; deeper output pixels are reported as interpolated', () => {
  const plan = planExport(400, 800, 36.87);
  const r = terrainExportResolution(14, plan.zoomOffset, 33.75);
  assert.equal(r.demZoom, 17);
  assert.ok(r.demMetresPerPx > 0.95 && r.demMetresPerPx < 1.05, String(r.demMetresPerPx));
  assert.ok(r.overzoom > 1);
});

test('32K terrain: a statewide export samples below the DEM ceiling without overzoom', () => {
  const r = terrainExportResolution(6, 0, 32.7);
  assert.equal(r.demZoom, 7);
  assert.ok(Math.abs(r.overzoom - 1) < 1e-9);
});
