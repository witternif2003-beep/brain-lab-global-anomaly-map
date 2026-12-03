import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepInReplay } from '../instrumentation-client';

test('replay network log keeps same-origin API calls and the page load, drops map tiles', () => {
  const o = 'https://brain-lab-six.vercel.app';
  assert.equal(keepInReplay(`${o}/api/ga-precip`, o), true);
  assert.equal(keepInReplay(`${o}/godseye-telemetry`, o, true), true);
  assert.equal(keepInReplay('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/20/1/2', o), false);
  assert.equal(keepInReplay('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/15/1/2.png', o), false);
  assert.equal(keepInReplay(`${o}/_next/static/chunk.js`, o), false);
});
