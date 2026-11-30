import { NextResponse } from "next/server";
import { VISITOR_QUERY, parseVisitorRow } from "../../../lib/visitor-tally";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const HOST = process.env.POSTHOG_API_HOST || "https://us.posthog.com";
const PROJECT = process.env.POSTHOG_PROJECT_ID || "778087";
const DOCS = "https://posthog.com/docs/api/queries";
const TTL_MS = 60_000;

let cache: { at: number; body: Record<string, unknown> } | null = null;

/** Visitor counts from PostHog, server-side so the personal API key never reaches the browser. */
export async function GET() {
  if (cache && Date.now() - cache.at < TTL_MS) return NextResponse.json(cache.body, { headers: { "Cache-Control": "public, s-maxage=60" } });
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  if (!key) return NextResponse.json({ error: "POSTHOG_PERSONAL_API_KEY is not set", source: DOCS }, { status: 503 });
  try {
    const r = await fetch(`${HOST}/api/projects/${PROJECT}/query/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query: VISITOR_QUERY } }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!r.ok) throw new Error(`PostHog HTTP ${r.status}`);
    const j = (await r.json()) as { results?: unknown[][] };
    const row = j.results?.[0];
    if (!row) throw new Error("PostHog returned no rows");
    const body = { ...parseVisitorRow(row), source: "PostHog web analytics (unique visitors = PostHog persons; bots filtered by PostHog)", sourceUrl: DOCS, retrievedAt: new Date().toISOString() };
    cache = { at: Date.now(), body };
    return NextResponse.json(body, { headers: { "Cache-Control": "public, s-maxage=60" } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err), source: DOCS }, { status: 502 });
  }
}
