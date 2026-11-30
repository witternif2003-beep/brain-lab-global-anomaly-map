import test from 'node:test';
import assert from 'node:assert/strict';
import { surfaceInfoBytes, otherSurfaceBytes } from '../../lib/map/surface-meter';
import { contextDrawingBufferBytes } from '../../lib/map/vram-budget';

test('a WebGL surface is modelled from its attributes', () => {
  const s = { kind: 'webgl' as const, width: 2048, height: 1024, antialias: false, preserveDrawingBuffer: true, attached: true };
  assert.equal(surfaceInfoBytes(s), contextDrawingBufferBytes(2048, 1024, { antialias: false, preserveDrawingBuffer: true }));
});

test('a 2D surface holds RGBA8 pixels', () => {
  assert.equal(surfaceInfoBytes({ kind: '2d', width: 1320, height: 2868, attached: true }), 1320 * 2868 * 4);
});

test('lost, detached and empty surfaces hold nothing', () => {
  assert.equal(surfaceInfoBytes({ kind: 'webgl', width: 100, height: 100, lost: true, attached: true }), 0);
  assert.equal(surfaceInfoBytes({ kind: '2d', width: 1000, height: 1000, attached: false }), 0);
  assert.equal(surfaceInfoBytes({ kind: 'webgl', width: 0, height: 100, attached: true }), 0);
});

test('nothing is counted before the meter is installed', () => {
  assert.equal(otherSurfaceBytes([]), 0);
});
