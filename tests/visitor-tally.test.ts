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

import { fetchVisitorTally } from '../lib/visitor-tally';

const ROW = [2, 5, 3, 14, 3, 14, 3, 14, '2026-11-30T08:42:10Z'];
const T = { host: 'https://ph.test', project: '1', key: 'k' };
const ok = () => new Response(JSON.stringify({ results: [ROW] }), { status: 200 });
const refreshOf = (init: RequestInit) => JSON.parse(String(init.body)).refresh as string;

test('visitor tally: a live answer is used as is', async () => {
  const seen: string[] = [];
  const t = await fetchVisitorTally(T, async (_u, init) => { seen.push(refreshOf(init)); return ok(); });
  assert.deepEqual(seen, ['blocking']);
  assert.equal(t.fromPosthogCache, false);
  assert.equal(t.allTimeVisitors, 3);
});

test('visitor tally: a timed-out live query falls back to PostHog cache', async () => {
  const seen: string[] = [];
  const t = await fetchVisitorTally(T, async (_u, init) => {
    seen.push(refreshOf(init));
    if (refreshOf(init) === 'blocking') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return ok();
  });
  assert.deepEqual(seen, ['blocking', 'force_cache']);
  assert.equal(t.fromPosthogCache, true);
  assert.equal(t.windows[0].pageviews, 5);
});

test('visitor tally: the live error is reported when the cache also fails', async () => {
  await assert.rejects(
    fetchVisitorTally(T, async (_u, init) => (refreshOf(init) === 'blocking' ? new Response('', { status: 429 }) : new Response('{}', { status: 200 }))),
    /PostHog HTTP 429/,
  );
});

test('visitor tally: a hung request is aborted by the timeout', async () => {
  const hang = (_u: string, init: RequestInit) => new Promise<Response>((_r, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
  await assert.rejects(fetchVisitorTally(T, hang, { live: 20, cache: 20 }), /timeout/i);
});
