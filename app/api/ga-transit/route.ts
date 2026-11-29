import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { decodeVehiclePositions, type TransitVehicle } from "../../../lib/transit/gtfs-rt";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const MARTA_VP = "https://gtfs-rt.itsmarta.com/TMGTFSRealTimeWebService/vehicle/vehiclepositions.pb";
const MARTA_DOCS = "https://www.itsmarta.com/app-developer-resources.aspx";
/** Positions older than this are dropped rather than drawn as if current. */
const MAX_AGE_S = 15 * 60;
const TTL_MS = 15_000;

export interface TransitPayload { source: string; sourceUrl: string; feedUrl: string; fetchedAt: string; feedTimestamp: string | null; sha256: string; dropped: number; vehicles: TransitVehicle[] }

let cache: { at: number; body: TransitPayload } | null = null;

async function build(): Promise<TransitPayload> {
  const r = await fetch(MARTA_VP, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error(`MARTA GTFS-realtime HTTP ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  const feed = decodeVehiclePositions(buf);
  const now = Date.now() / 1000;
  const fresh = feed.vehicles.filter((v) => v.timestamp === null || now - v.timestamp <= MAX_AGE_S);
  return {
    source: "MARTA GTFS-realtime vehicle positions (public developer feed); route names from MARTA GTFS routes.txt",
    sourceUrl: MARTA_DOCS,
    feedUrl: MARTA_VP,
    fetchedAt: new Date().toISOString(),
    feedTimestamp: feed.timestamp ? new Date(feed.timestamp * 1000).toISOString() : null,
    sha256: createHash("sha256").update(buf).digest("hex"),
    dropped: feed.vehicles.length - fresh.length,
    vehicles: fresh,
  };
}

export async function GET() {
  try {
    if (!cache || Date.now() - cache.at > TTL_MS) cache = { at: Date.now(), body: await build() };
    return NextResponse.json(cache.body, { headers: { "Cache-Control": "public, max-age=15" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message, sourceUrl: MARTA_DOCS }, { status: 502 });
  }
}
