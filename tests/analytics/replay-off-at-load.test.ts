import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayOffAtLoad } from '../../instrumentation-client';

test('session replay is disabled at PostHog init when God\'s Eye opens on a touch device', () => {
  assert.equal(replayOffAtLoad('/godseye-telemetry', 5), true);
  assert.equal(replayOffAtLoad('/godseye-telemetry', 0), false);
  assert.equal(replayOffAtLoad('/three-pillars', 5), false);
});
