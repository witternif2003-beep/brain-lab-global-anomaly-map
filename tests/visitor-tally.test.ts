import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VISITOR_QUERY, parseVisitorRow } from '../lib/visitor-tally';

test('visitor tally: query covers 1/7/30-day windows and parses the result row', () => {
  for (const d of [1, 7, 30]) assert.match(VISITOR_QUERY, new RegExp(`interval ${d} day`));
  assert.match(VISITOR_QUERY, /event = '\$pageview'/);
  const t = parseVisitorRow([2, 5, 3, 14, 3, 14, 3, 14, '2026-11-30T08:42:10Z']);
  assert.deepEqual(t.windows.map((w) => [w.key, w.visitors, w.pageviews]), [['day', 2, 5], ['week', 3, 14], ['month', 3, 14]]);
  assert.equal(t.allTimeVisitors, 3);
  assert.equal(t.allTimePageviews, 14);
  assert.equal(t.firstSeen, '2026-11-30T08:42:10Z');
  assert.equal(parseVisitorRow([0, 0, 0, 0, 0, 0, 0, 0, '1970-01-01']).firstSeen, null);
});
