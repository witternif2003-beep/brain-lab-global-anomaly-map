import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUsgsOgcLatest } from '../lib/ga-live-markers/parse';

const now = Date.parse('2026-11-30T10:00:00Z');
const f = (id: string, time: string, value: string | null, approval = 'Provisional') => ({
  geometry: { coordinates: [-83.88, 33.5] },
  properties: { monitoring_location_id: id, time, value, unit_of_measure: 'ft', approval_status: approval },
});

test('USGS OGC latest-continuous: keeps recent readings, names sites, drops stale/invalid series', () => {
  const out = parseUsgsOgcLatest({
    features: [
      f('USGS-02208000', '2026-11-30T09:15:00+00:00', '4.39'),
      f('USGS-02334430', '2011-10-01T04:45:00+00:00', '7.1'),
      f('USGS-02335000', '2026-11-30T09:00:00+00:00', '-999999'),
      f('USGS-02336000', '2026-11-30T09:00:00+00:00', null),
      f('USGS-02337000', '2026-11-30T09:30:00+00:00', '2.5', 'Approved'),
    ],
  }, new Map([['USGS-02208000', 'YELLOW RIVER NR COVINGTON, GA']]), now);
  assert.equal(out.length, 2);
  const [a, b] = out;
  assert.equal(a.label, 'YELLOW RIVER NR COVINGTON, GA');
  assert.deepEqual(a.props, { site: '02208000', gageHeightFt: 4.39, unit: 'ft', provisional: true });
  assert.equal(a.observedAt, '2026-11-30T09:15:00.000Z');
  assert.equal(b.label, 'USGS 02337000');
  assert.equal(b.props.provisional, false);
});
