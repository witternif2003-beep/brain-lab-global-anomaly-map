import test from 'node:test';
import assert from 'node:assert/strict';
import { nextLidarCap, parseLidarCap, LIDAR_CAP_FLOOR, LIDAR_CAP_TTL_MS } from '../../lib/map/lidar-crash-cap';

test('a LiDAR-heavy crash caps at 75% of the crash count', () => {
  assert.deepEqual(nextLidarCap(null, 1_826_538, 1000), { points: 1_369_903, at: 1000 });
});

test('repeated crashes ratchet down and never go below the floor', () => {
  const a = nextLidarCap(null, 1_367_894, 0)!;
  const b = nextLidarCap(a, 2_000_000, 10)!;
  assert.equal(b.points, a.points);
  assert.equal(nextLidarCap(b, 600_000, 20)!.points, 450_000);
  assert.equal(nextLidarCap(null, 300_000_0 / 10, 0)?.points ?? LIDAR_CAP_FLOOR, LIDAR_CAP_FLOOR);
});

test('tile-driven crashes with little LiDAR leave LiDAR alone', () => {
  assert.equal(nextLidarCap(null, 168_160, 0), null);
  assert.equal(nextLidarCap(null, null, 0), null);
});

test('the cap expires after 24 h', () => {
  const a = nextLidarCap(null, 1_000_000, 0)!;
  assert.equal(nextLidarCap(a, null, LIDAR_CAP_TTL_MS + 1), null);
  assert.equal(nextLidarCap(a, null, 5)?.points, 750_000);
});

test('parse rejects junk', () => {
  assert.equal(parseLidarCap('nope'), null);
  assert.equal(parseLidarCap('{"points":"x","at":1}'), null);
  assert.deepEqual(parseLidarCap('{"points":5,"at":1}'), { points: 5, at: 1 });
});
