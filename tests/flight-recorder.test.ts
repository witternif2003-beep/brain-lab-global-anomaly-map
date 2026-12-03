import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CRASH_MAX_AGE_MS, crashedRing, parseRing, pushSample, type FlightSample } from '../lib/map/flight-recorder';

const s = (t: number): FlightSample => ({ t, zoom: 19, pitch: 60, gpuMB: 360, gpuRatio: 0.7, lidarPoints: 0, deckMarkers: 100, mapTiles: 40, terrainTiles: 13, heapMB: null, latched: true });

test('flight recorder: keeps the last samples and reports only unclean, recent exits', () => {
  let ring = { clean: true, samples: [] as FlightSample[] };
  for (let i = 0; i < 20; i++) ring = pushSample(ring, s(i * 5_000), 12);
  assert.equal(ring.samples.length, 12);
  assert.equal(ring.clean, false);
  const now = 100_000;
  assert.equal(crashedRing(ring, now)?.length, 12);
  assert.equal(crashedRing({ ...ring, clean: true }, now), null);
  assert.equal(crashedRing(ring, 95_000 + CRASH_MAX_AGE_MS + 1), null);
  assert.equal(crashedRing(null, now), null);
  assert.deepEqual(parseRing(JSON.stringify(ring)), ring);
  assert.equal(parseRing('not json'), null);
});
