import test from 'node:test';
import assert from 'node:assert/strict';
import { ancestorCrop, esriTileUrl, ESRI_FILL_TILES, parseEsriFillUrl } from '../../lib/map/esri-fill';

test('ancestor crop: one level up covers a quarter of the parent', () => {
  assert.deepEqual(ancestorCrop(21, 568_001, 830_003, 1), { z: 20, x: 284_000, y: 415_001, sx: 128, sy: 128, size: 128 });
  assert.deepEqual(ancestorCrop(21, 568_000, 830_002, 1), { z: 20, x: 284_000, y: 415_001, sx: 0, sy: 0, size: 128 });
});

test('ancestor crop: the four children tile the parent exactly', () => {
  for (const up of [1, 2, 3]) {
    const k = 2 ** up;
    const seen = new Set<string>();
    for (let dx = 0; dx < k; dx++) for (let dy = 0; dy < k; dy++) {
      const c = ancestorCrop(18, 40 * k + dx, 70 * k + dy, up);
      assert.equal(c.x, 40);
      assert.equal(c.y, 70);
      assert.equal(c.size * k, 256);
      seen.add(`${c.sx},${c.sy}`);
    }
    assert.equal(seen.size, k * k);
  }
});

test('fill URLs round-trip to Esri tile URLs', () => {
  const url = ESRI_FILL_TILES.replace('{z}', '21').replace('{y}', '830003').replace('{x}', '568001');
  assert.deepEqual(parseEsriFillUrl(url), { z: 21, y: 830_003, x: 568_001 });
  assert.equal(parseEsriFillUrl('https://example.com/1/2/3'), null);
  assert.equal(esriTileUrl(21, 830_003, 568_001), 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/21/830003/568001?blankTile=false');
});

test('transformRequest routes only Esri imagery tiles through the fill protocol', async () => {
  const { esriFillRequest } = await import('../../lib/map/esri-fill');
  assert.deepEqual(esriFillRequest(esriTileUrl(21, 830_003, 568_001)), { url: 'esrifill://21/830003/568001' });
  assert.equal(esriFillRequest('https://tiles.openfreemap.org/planet/1/2/3.pbf'), undefined);
  assert.equal(esriFillRequest('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/3/2/1'), undefined);
});
