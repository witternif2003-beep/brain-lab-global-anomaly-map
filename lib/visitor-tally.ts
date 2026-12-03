/** Visitor tally for the God's Eye page, read from PostHog web analytics (HogQL query API). */
export const VISITOR_WINDOWS = [
  { key: 'day', label: '24 HOURS', days: 1 },
  { key: 'week', label: '7 DAYS', days: 7 },
  { key: 'month', label: '30 DAYS', days: 30 },
] as const;

export interface VisitorWindow { key: string; label: string; visitors: number; pageviews: number }
export interface VisitorTally { windows: VisitorWindow[]; allTimeVisitors: number; allTimePageviews: number; firstSeen: string | null }

/** Unique visitors (PostHog persons) and page views per window, plus all-time totals. */
export const VISITOR_QUERY = [
  'select',
  ...VISITOR_WINDOWS.map((w) => `countDistinctIf(person_id, timestamp > now() - interval ${w.days} day), countIf(timestamp > now() - interval ${w.days} day),`),
  'count(distinct person_id), count(), min(timestamp)',
  "from events where event = '$pageview'",
].join(' ');

/** Parses the single result row of VISITOR_QUERY. */
export function parseVisitorRow(row: unknown[]): VisitorTally {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  const windows = VISITOR_WINDOWS.map((w, i) => ({ key: w.key, label: w.label, visitors: n(row[i * 2]), pageviews: n(row[i * 2 + 1]) }));
  const k = VISITOR_WINDOWS.length * 2;
  const first = row[k + 2];
  return { windows, allTimeVisitors: n(row[k]), allTimePageviews: n(row[k + 1]), firstSeen: typeof first === 'string' && n(row[k + 1]) > 0 ? first : null };
}

export const POSTHOG_QUERY_DOCS = 'https://posthog.com/docs/api/queries';
/**
 * PostHog runs at most 3 queries per project at once and may queue a query for up to 30 s before its 10 s execution limit
 * (posthog.com/docs/api/queries, "Rate limits"), so a 10 s client timeout failed whenever the query queued.
 */
export const VISITOR_QUERY_TIMEOUT_MS = 24_000;
export const VISITOR_CACHE_TIMEOUT_MS = 4_000;

export interface PosthogTarget { host: string; project: string; key: string }
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function runQuery(t: PosthogTarget, refresh: 'blocking' | 'force_cache', timeoutMs: number, f: Fetch): Promise<VisitorTally> {
  const r = await f(`${t.host}/api/projects/${t.project}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: VISITOR_QUERY }, refresh, name: 'godseye_visitor_tally' }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
  if (!r.ok) throw new Error(`PostHog HTTP ${r.status}`);
  const j = (await r.json()) as { results?: unknown[][] };
  const row = j.results?.[0];
  if (!row) throw new Error('PostHog returned no rows');
  return parseVisitorRow(row);
}

/**
 * Live query first; if it fails or times out, PostHog's own cached result (`refresh: force_cache` never computes, so it answers
 * quickly and still works when the query budget is exhausted). Throws the live error only when both fail.
 */
export async function fetchVisitorTally(t: PosthogTarget, f: Fetch = fetch, timeouts = { live: VISITOR_QUERY_TIMEOUT_MS, cache: VISITOR_CACHE_TIMEOUT_MS }): Promise<VisitorTally & { fromPosthogCache: boolean }> {
  try {
    return { ...(await runQuery(t, 'blocking', timeouts.live, f)), fromPosthogCache: false };
  } catch (live) {
    try {
      return { ...(await runQuery(t, 'force_cache', timeouts.cache, f)), fromPosthogCache: true };
    } catch {
      throw live;
    }
  }
}
