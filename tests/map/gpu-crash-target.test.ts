import test from 'node:test';
import assert from 'node:assert/strict';
import { nextGpuCap, parseGpuCap, withGpuCrashTarget, GPU_CAP_FLOOR_BYTES, GPU_CAP_TTL_MS } from '../../lib/map/gpu-crash-target';

const MB = 1024 * 1024;

test('a crash caps the target at 75% of the ledger total', () => {
  assert.deepEqual(nextGpuCap(null, 237, 1000), { bytes: Math.floor(237 * MB * 0.75), at: 1000 });
});

test('later crashes ratchet down and never below the floor', () => {
  const a = nextGpuCap(null, 237, 0)!;
  assert.equal(nextGpuCap(a, 300, 10)!.bytes, a.bytes);
  assert.equal(nextGpuCap(a, 200, 10)!.bytes, 150 * MB);
  assert.equal(nextGpuCap(null, 100, 0)!.bytes, GPU_CAP_FLOOR_BYTES);
});

test('missing crash totals keep a live cap and expiry drops it', () => {
  const a = nextGpuCap(null, 200, 0)!;
  assert.deepEqual(nextGpuCap(a, null, 5), a);
  assert.equal(nextGpuCap(a, null, GPU_CAP_TTL_MS), null);
  assert.equal(nextGpuCap(null, null, 0), null);
});

test('invalid stored payloads are rejected', () => {
  assert.equal(parseGpuCap('not json'), null);
  assert.equal(parseGpuCap('{"bytes":"x","at":1}'), null);
  assert.deepEqual(parseGpuCap('{"bytes":5,"at":1}'), { bytes: 5, at: 1 });
});

test('desktops keep their target; without storage touch keeps it too', () => {
  assert.equal(withGpuCrashTarget(4096 * MB, false), 4096 * MB);
  assert.equal(withGpuCrashTarget(512 * MB, true), 512 * MB);
});
