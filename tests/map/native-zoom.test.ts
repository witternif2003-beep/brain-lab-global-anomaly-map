import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capSpec, pitchedCap, bottomStretch, foregroundScale, esriNativeTileZoom, mapZoomForGroundRes, nativeZoomCap, tileXY, installNativeZoomCap, ESRI_TILEMAP, zoomForViewWidth } from '../../lib/map/native-zoom';
import { PHOTO_COVER_LAYER, withImageryUnderlay, withPhotoCover } from '../../lib/map/ground-fallback';
import { readFileSync } from 'node:fs';

const tilemapFetcher = (maxZ: number) =>
  (async (url: string) => {
    const z = Number(String(url).slice(ESRI_TILEMAP.length + 1).split('/')[0]);
    return new Response(JSON.stringify({ data: [z <= maxZ ? 1 : 0] }), { status: 200 });
  }) as unknown as typeof fetch;

test('tileXY matches the slippy-map formula used by the Esri tilemap probe', () => {
  assert.deepEqual(tileXY(0, 0, 1), { x: 1, y: 1 });
  assert.deepEqual(tileXY(-84.39, 33.75, 19), { x: 139242, y: 209875 });
});

test('esriNativeTileZoom returns the deepest real tile and null when every probe fails', async () => {
  assert.equal(await esriNativeTileZoom(-83.81, 34.87, tilemapFetcher(19)), 19);
  assert.equal(await esriNativeTileZoom(-84.39, 33.75, tilemapFetcher(20)), 20);
  assert.equal(await esriNativeTileZoom(-150, 0, tilemapFetcher(9)), 9);
  const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
  assert.equal(await esriNativeTileZoom(0, 0, down), null);
});

test('caps put one photo pixel on one CSS pixel; vector basemaps are uncapped', () => {
  assert.equal(nativeZoomCap('satellite', 19, 33), 18);
  assert.equal(nativeZoomCap('terrain', 20, 33), 19);
  assert.equal(nativeZoomCap('topo', 19, 33), 15);
  assert.equal(nativeZoomCap('satellite', 22, 33), 20, 'photos past the source maxzoom 21 are never fetched');
  assert.equal(nativeZoomCap('dark', 19, 33), null);
  const naip = nativeZoomCap('naip', 19, 33.75)!;
  assert.ok(Math.abs(naip - mapZoomForGroundRes(33.75, 0.6)) < 1e-12 && naip > 16.7 && naip < 16.8);
  // 0.6 m per CSS pixel at the cap
  const mpp = (2 * Math.PI * 6378137 * Math.cos((33.75 * Math.PI) / 180)) / (512 * 2 ** naip);
  assert.ok(Math.abs(mpp - 0.6) < 1e-9);
});

test('installNativeZoomCap sets maxZoom from the probe and re-caps on basemap change', async () => {
  let max = 22;
  const handlers: Record<string, () => void> = {};
  const container = { dataset: {} as Record<string, string>, clientWidth: 390 };
  let cover: unknown = null;
  const map = {
    getCenter: () => ({ lng: -83.81, lat: 34.87 }),
    getLayer: (id: string) => (id === PHOTO_COVER_LAYER ? {} : undefined),
    setPaintProperty: (_id: string, _k: string, v: unknown) => { cover = v; },
    setMaxZoom: (z: number) => { max = z; },
    getContainer: () => container,
    on: (e: string, f: () => void) => { handlers[e] = f; },
    off: () => {},
  };
  let basemap = 'satellite';
  const cap = installNativeZoomCap(map as never, () => basemap, { fetcher: tilemapFetcher(19) });
  await cap.refresh();
  const tenM = zoomForViewWidth(34.87, 390)!;
  assert.ok(Math.abs(tenM - 21.2) < 0.1, `10 m across 390 px at 34.87° = z${tenM}`);
  assert.equal(max, tenM, 'zoom reaches 10 m across the screen');
  assert.equal(JSON.parse(container.dataset.zoomCap).cap, 18, 'photo detail still ends at z18');
  assert.deepEqual(cover, ['interpolate', ['linear'], ['zoom'], 18, 0, 18.5, 1], 'photo fades out past its detail');
  assert.equal(JSON.parse(container.dataset.zoomCap).probed, true);
  basemap = 'dark';
  await cap.refresh();
  assert.equal(max, tenM);
  assert.equal(cover, 0, 'vector basemap: nothing to hide');
  cap.dispose();
});

test('foregroundScale lowers the cap for pitched views and is 1 when flat', () => {
  const container = { clientWidth: 512, clientHeight: 512 };
  const at = (mppOf: (y: number) => number) => ({
    getContainer: () => container,
    unproject: ([x, y]: [number, number]) => ({ distanceTo: (o: { x: number }) => Math.abs(o.x - x) * mppOf(y), x }),
  });
  assert.equal(foregroundScale(at(() => 0.25) as never), 1);
  const pitched = at((y) => (y > 300 ? 0.16 : 0.25));
  assert.ok(Math.abs(foregroundScale(pitched as never) - 0.25 / 0.16) < 1e-9);
});

test('pitchedCap: flat views keep the flat cap; pitched views drop until the nearest row is not enlarged', () => {
  const spec = capSpec('satellite', 19, 34.87)!;
  assert.deepEqual(pitchedCap(spec, 1, 34.87).cap, 18);
  assert.ok(Math.abs(bottomStretch(spec, 18, 1, 34.87) - 1) < 1e-9);
  const p60 = pitchedCap(spec, 1.563, 34.87);
  assert.ok(p60.cap < 18 && p60.cap >= 16);
  assert.ok(Math.abs(p60.stretch - bottomStretch(spec, p60.cap, 1.563, 34.87)) < 1e-12);
  // rounding to the next coarser tile at z+1 < 18.5 must be modelled, not ignored
  assert.ok(bottomStretch(spec, 17.4, 1.563, 34.87) > 1.9);
});

test('photo cover sits right above the last photo layer, below everything drawn', () => {
  const style = { sources: {}, layers: [{ id: 'bg', type: 'background' }, { id: 'sat', type: 'raster' }, { id: 'naip', type: 'raster' }, { id: 'roads', type: 'line' }] };
  const out = withPhotoCover(style) as typeof style;
  assert.deepEqual(out.layers.map((l) => l.id), ['bg', 'sat', 'naip', PHOTO_COVER_LAYER, 'roads']);
  assert.equal(withPhotoCover(out), out, 'added once');
  const sat = { sources: { sat: { type: 'raster', tiles: ['https://x/{z}/{y}/{x}'] } }, layers: [{ id: 'sat', type: 'raster' }] };
  assert.deepEqual((withImageryUnderlay(sat, true) as typeof style).layers.map((l) => l.id), ['ga-sat-underlay', 'sat', PHOTO_COVER_LAYER], 'every basemap style (built by withImageryUnderlay) gets the cover');
  assert.equal(readFileSync('components/GodsEyeMap.tsx', 'utf8').split('withImageryUnderlay(').length - 1, 3);
});
