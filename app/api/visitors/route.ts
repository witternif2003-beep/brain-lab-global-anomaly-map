import { NextResponse } from "next/server";
import { fetchVisitorTally, POSTHOG_QUERY_DOCS as DOCS } from "../../../lib/visitor-tally";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const HOST = process.env.POSTHOG_API_HOST || "https://us.posthog.com";
const PROJECT = process.env.POSTHOG_PROJECT_ID || "778087";
const TTL_MS = 60_000;
const SOURCE = "PostHog web analytics (unique visitors = PostHog persons; bots filtered by PostHog)";
/** The CDN keeps serving the last good tally for a day while it refreshes in the background. */
const OK_CACHE = "public, s-maxage=60, stale-while-revalidate=86400";

let lastGood: { at: number; body: Record<string, unknown> } | null = null;

/** Visitor counts from PostHog, server-side so the personal API key never reaches the browser. */
export async function GET() {
  if (lastGood && Date.now() - lastGood.at < TTL_MS) return NextResponse.json(lastGood.body, { headers: { "Cache-Control": OK_CACHE } });
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  if (!key) return NextResponse.json({ error: "POSTHOG_PERSONAL_API_KEY is not set", source: DOCS }, { status: 503 });
  try {
    const tally = await fetchVisitorTally({ host: HOST, project: PROJECT, key });
    const body = { ...tally, source: SOURCE, sourceUrl: DOCS, retrievedAt: new Date().toISOString() };
    lastGood = { at: Date.now(), body };
    return NextResponse.json(body, { headers: { "Cache-Control": OK_CACHE } });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (lastGood) return NextResponse.json({ ...lastGood.body, stale: true, staleError: error }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error, source: DOCS }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
