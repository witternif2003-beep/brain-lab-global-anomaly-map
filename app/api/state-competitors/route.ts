import { NextResponse } from "next/server";
import {
  BLS_FLAT, QCEW_API, COMPARED, METRICS, cesId, lausId, opportunities, parseBlsFlat, parseQcewStates, pctChange, qcewCandidates, scoreStates,
  type MetricKey, type Obs, type QcewState,
} from "../../../lib/state-competitors";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** BLS blocks download.bls.gov requests without contact details in the User-Agent. */
const UA = process.env.BLS_USER_AGENT || "brain-lab-six.vercel.app public-data dashboard (contact: witternif2003@gmail.com)";
const TTL_MS = 6 * 60 * 60_000;
const CACHE = "public, s-maxage=21600, stale-while-revalidate=86400";

const FILES = {
  laus: `${BLS_FLAT}/la/la.data.3.AllStatesS`,
  nonfarm: `${BLS_FLAT}/sm/sm.data.55.TotalNonFarmStateWide.All`,
  mfg: `${BLS_FLAT}/sm/sm.data.63.Manufacturing.Current`,
  transUtil: `${BLS_FLAT}/sm/sm.data.69.TransUtilities.Current`,
};
const QCEW_INDUSTRIES = { total: "10", tw: "48_49", mfg: "31_33", hc: "62" } as const;

let lastGood: { at: number; body: Record<string, unknown> } | null = null;

async function text(url: string, ms = 25_000): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(ms), cache: "no-store" });
  if (!r.ok) throw new Error(`${new URL(url).pathname.split("/").pop()} HTTP ${r.status}`);
  return r.text();
}

async function qcew(): Promise<{ year: number; qtr: number; data: Record<keyof typeof QCEW_INDUSTRIES, Map<string, QcewState>> }> {
  for (const { year, qtr } of qcewCandidates(new Date())) {
    const probe = await fetch(`${QCEW_API}/${year}/${qtr}/industry/10.csv`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25_000), cache: "no-store" });
    if (!probe.ok) continue;
    const total = parseQcewStates(await probe.text());
    const [tw, mfg, hc] = await Promise.all([QCEW_INDUSTRIES.tw, QCEW_INDUSTRIES.mfg, QCEW_INDUSTRIES.hc].map(async (i) => parseQcewStates(await text(`${QCEW_API}/${year}/${qtr}/industry/${i}.csv`))));
    return { year, qtr, data: { total, tw, mfg, hc } };
  }
  throw new Error("no QCEW quarter found in the last 6 quarters");
}

const latestPeriod = (m: Map<string, Obs>) => [...m.values()].map((o) => o.period).sort().at(-1) ?? "";

async function build() {
  const errors: string[] = [];
  const settle = async <T,>(p: Promise<T>): Promise<T | null> => p.catch((e) => { errors.push(e instanceof Error ? e.message : String(e)); return null; });
  const [laus, nonfarm, mfg, transUtil, q] = await Promise.all([
    settle(text(FILES.laus).then((t) => parseBlsFlat(t, new Set(COMPARED.flatMap((s) => [lausId(s.fips, "03"), lausId(s.fips, "08")]))))),
    settle(text(FILES.nonfarm).then((t) => parseBlsFlat(t, new Set(COMPARED.map((s) => cesId(s.fips, "00000000")))))),
    settle(text(FILES.mfg).then((t) => parseBlsFlat(t, new Set(COMPARED.map((s) => cesId(s.fips, "30000000")))))),
    settle(text(FILES.transUtil).then((t) => parseBlsFlat(t, new Set(COMPARED.map((s) => cesId(s.fips, "43000000")))))),
    settle(qcew()),
  ]);
  if (!laus && !nonfarm && !mfg && !transUtil && !q) throw new Error(errors.join("; "));
  const rows = COMPARED.map((s) => {
    const metrics: Partial<Record<MetricKey, number | null>> = {
      unempRate: laus?.get(lausId(s.fips, "03"))?.value ?? null,
      lfpr: laus?.get(lausId(s.fips, "08"))?.value ?? null,
      nonfarm12m: pctChange(nonfarm?.get(cesId(s.fips, "00000000"))),
      mfg12m: pctChange(mfg?.get(cesId(s.fips, "30000000"))),
      transUtil12m: pctChange(transUtil?.get(cesId(s.fips, "43000000"))),
      twEmpYoY: q?.data.tw.get(s.fips)?.empYoYPct ?? null,
      twLq: q?.data.tw.get(s.fips)?.lq ?? null,
      mfgEmpYoY: q?.data.mfg.get(s.fips)?.empYoYPct ?? null,
      mfgLq: q?.data.mfg.get(s.fips)?.lq ?? null,
      hcEmpYoY: q?.data.hc.get(s.fips)?.empYoYPct ?? null,
      hcLq: q?.data.hc.get(s.fips)?.lq ?? null,
      avgWeeklyWage: q?.data.total.get(s.fips)?.avgWeeklyWage ?? null,
    };
    return { ...s, metrics };
  });
  const scored = scoreStates(rows);
  const cesPeriod = [nonfarm, mfg, transUtil].filter(Boolean).map((m) => latestPeriod(m!)).sort().at(-1) ?? "";
  const periods = { LAUS: laus ? latestPeriod(laus) : "", CES: cesPeriod, QCEW: q ? `${q.year} Q${q.qtr}` : "" };
  return {
    retrievedAt: new Date().toISOString(),
    metrics: METRICS,
    states: scored,
    opportunities: opportunities(scored, periods),
    sources: [
      { id: "LAUS", name: "BLS Local Area Unemployment Statistics, seasonally adjusted", period: periods.LAUS, url: "https://www.bls.gov/lau/", file: FILES.laus },
      { id: "CES", name: "BLS Current Employment Statistics (State and Metro), seasonally adjusted", period: periods.CES, url: "https://www.bls.gov/sae/", file: FILES.nonfarm },
      { id: "QCEW", name: "BLS Quarterly Census of Employment and Wages, private ownership", period: periods.QCEW, url: "https://www.bls.gov/cew/", file: QCEW_API },
    ],
    errors,
  };
}

/** Georgia vs the 50 states, DC and Puerto Rico from the latest BLS releases; refreshed every 6 h (BLS publishes monthly/quarterly). */
export async function GET() {
  if (lastGood && Date.now() - lastGood.at < TTL_MS) return NextResponse.json(lastGood.body, { headers: { "Cache-Control": CACHE } });
  try {
    const body = await build();
    lastGood = { at: Date.now(), body };
    return NextResponse.json(body, { headers: { "Cache-Control": CACHE } });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (lastGood) return NextResponse.json({ ...lastGood.body, stale: true, staleError: error }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
