import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bboxParam, covers, parseBbox, parseLimit, viewWindow, VIEW_WINDOW_API_MAX, VIEW_WINDOW_LAYERS, VIEW_WINDOW_MAX_MARKERS, VIEW_WINDOW_MIN_ZOOM, windowMarkers } from '../../lib/ga-live-markers/view-window';
import type { LiveMarker } from '../../lib/ga-live-markers/parse';

const m = (lon: number, lat: number): LiveMarker => ({ lon, lat, observedAt: null, label: '', props: {} });

test('phone budget is fixed: five dense layers, from zoom 12, at most 4,000 each (20,000 total, down from ~72,600 statewide)', () => {
  assert.deepEqual([...VIEW_WINDOW_LAYERS], ['equipment', 'opencellid', 'signals', 'alpr', 'towers']);
  assert.ok(VIEW_WINDOW_MIN_ZOOM >= 12);
  assert.ok(VIEW_WINDOW_MAX_MARKERS <= 4000);
  assert.ok(VIEW_WINDOW_LAYERS.length * VIEW_WINDOW_MAX_MARKERS <= 20000);
});

test('window markers: inside the box only, nearest the centre first, capped', () => {
  const b = { west: -85, south: 33, east: -84, north: 34 };
  const r = windowMarkers([m(-84.9, 33.9), m(-84.5, 33.5), m(-83, 33.5), m(-84.6, 33.45)], b, 2);
  assert.equal(r.inWindow, 3);
  assert.deepEqual(r.markers.map((x) => x.lon), [-84.5, -84.6]);
  assert.equal(windowMarkers([m(-84.5, 33.5)], b, 0).markers.length, 0);
});

test('view window pads one span each side, snaps outward and covers the view', () => {
  const v = { west: -84.43, south: 33.71, east: -84.33, north: 33.81 };
  const w = viewWindow(v);
  assert.ok(covers(w, v));
  assert.ok(covers(w, { west: v.west - 0.1, south: v.south - 0.1, east: v.east + 0.1, north: v.north + 0.1 }));
  for (const x of [w.west, w.south, w.east, w.north]) assert.ok(Math.abs(x * 20 - Math.round(x * 20)) < 1e-9, String(x));
  assert.equal(parseBbox(bboxParam(w))!.west, w.west);
});

test('API rejects malformed boxes and clamps the limit', () => {
  for (const s of [null, '', '1,2,3', 'a,b,c,d', '-84,33,-85,34', '-84,34,-83,33', '-200,0,0,1', '-84,,-83,34']) assert.equal(parseBbox(s), null, String(s));
  assert.equal(parseLimit(null), VIEW_WINDOW_MAX_MARKERS);
  assert.equal(parseLimit('-5'), VIEW_WINDOW_MAX_MARKERS);
  assert.equal(parseLimit('999999'), VIEW_WINDOW_API_MAX);
  assert.equal(parseLimit('12'), 12);
});

test('the God\'s Eye live-marker layer uses the view window on touch devices', () => {
  const src = readFileSync(new URL('../../lib/ga-live-markers-layer.ts', import.meta.url), 'utf8');
  assert.match(src, /isTouchDevice\(\) \? VIEW_WINDOW_LAYERS/);
  assert.match(src, /&bbox=\$\{bboxParam\(win\)\}&limit=\$\{VIEW_WINDOW_MAX_MARKERS\}/);
  assert.match(src, /map\.getZoom\(\) < VIEW_WINDOW_MIN_ZOOM/);
});
