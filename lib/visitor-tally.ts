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
