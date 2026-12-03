import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addImageryUnderlay, GROUND_FALLBACK_COLOR, IMAGERY_UNDERLAY_LAYER, IMAGERY_UNDERLAY_MAXZOOM } from '../../lib/map/ground-fallback';
import { ROAD_ASPHALT_COLOR } from '../../lib/ga-roads-overlay';

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('unloaded-imagery fallback colour can never be mistaken for asphalt (WCAG contrast >= 2 against every road class)', () => {
  for (const [cls, c] of Object.entries(ROAD_ASPHALT_COLOR)) assert.ok(contrast(GROUND_FALLBACK_COLOR, c) >= 2, `${cls} ${c}: ${contrast(GROUND_FALLBACK_COLOR, c).toFixed(2)}`);
});

const fakeMap = (withSat = true) => {
  const layers: Array<{ id: string; type: string; source?: string; before?: string; paint?: Record<string, unknown> }> = withSat ? [{ id: 'sat', type: 'raster', source: 'sat' }] : [];
  const sources: Record<string, Record<string, unknown>> = withSat ? { sat: { type: 'raster', tiles: ['https://example.test/{z}/{y}/{x}'], tileSize: 256 } } : {};
  return {
    layers, sources,
    getLayer: (id: string) => layers.find((l) => l.id === id),
    getSource: (id: string) => sources[id],
    getStyle: () => ({ sources }),
    getPaintProperty: (_id: string, k: string) => (k === 'raster-contrast' ? 0.2 : undefined),
    addSource: (id: string, s: Record<string, unknown>) => { sources[id] = s; },
    addLayer: (l: { id: string; type: string }, before?: string) => layers.push({ ...l, before }),
  };
};

test('imagery underlay: same tiles and look as the sharp layer, drawn under it, capped at a low zoom on phones, added once', () => {
  const m = fakeMap();
  assert.equal(addImageryUnderlay(m as never, true), true);
  assert.equal(addImageryUnderlay(m as never, true), false);
  const l = m.layers.find((x) => x.id === IMAGERY_UNDERLAY_LAYER)!;
  assert.equal(l.before, 'sat');
  assert.equal(l.paint?.['raster-contrast'], 0.2);
  const src = m.sources[l.source!];
  assert.deepEqual(src.tiles, m.sources.sat.tiles);
  assert.equal(src.maxzoom, IMAGERY_UNDERLAY_MAXZOOM.touch);
  assert.ok(IMAGERY_UNDERLAY_MAXZOOM.touch <= 12, 'phone underlay budget must stay a few dozen tiles per view');
});

test('imagery underlay is a no-op on basemaps without the satellite layer', () => {
  assert.equal(addImageryUnderlay(fakeMap(false) as never, true), false);
});

test('underlay is the FIRST style source so its tiles enter MapLibre\'s FIFO image queue before the zoom 20-21 photo tiles', async () => {
  const { withImageryUnderlay, PHOTO_COVER_LAYER } = await import('../../lib/map/ground-fallback');
  const style = {
    version: 8,
    sources: { sat: { type: 'raster', tiles: ['https://example.test/{z}/{y}/{x}'], tileSize: 256, maxzoom: 21 }, 'terrain-dem': { type: 'raster-dem' } },
    layers: [{ id: 'bg', type: 'background' }, { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': 0.3 } }],
  };
  const out = withImageryUnderlay(style, true);
  assert.equal(Object.keys(out.sources)[0], `${IMAGERY_UNDERLAY_LAYER}-src`);
  assert.deepEqual(out.layers.map((l) => l.id), ['bg', IMAGERY_UNDERLAY_LAYER, 'sat', PHOTO_COVER_LAYER], 'underlay sits directly under the sharp layer; the photo cover right above it');
  const u = (out.sources as Record<string, { tiles?: string[]; maxzoom?: number }>)[`${IMAGERY_UNDERLAY_LAYER}-src`];
  assert.deepEqual(u.tiles, style.sources.sat.tiles);
  assert.equal(u.maxzoom, IMAGERY_UNDERLAY_MAXZOOM.touch);
  assert.equal(style.sources.sat.maxzoom, 21, 'sharp source untouched: full-resolution ceiling kept');
  assert.equal((out.sources as Record<string, { maxzoom?: number }>).sat.maxzoom, 21);
  assert.equal(withImageryUnderlay(out, true), out, 'idempotent');
  assert.equal(withImageryUnderlay('https://demotiles.maplibre.org/style.json', true), 'https://demotiles.maplibre.org/style.json');
  const m = fakeMap();
  m.layers.push({ id: IMAGERY_UNDERLAY_LAYER, type: 'raster' });
  assert.equal(addImageryUnderlay(m as never, true), false, 'runtime path is a no-op once the style carries the underlay');
});
