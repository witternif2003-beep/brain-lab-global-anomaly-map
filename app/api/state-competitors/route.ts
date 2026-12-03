import { NextResponse } from "next/server";
import {
  BLS_FLAT, QCEW_API, COMPARED, METRICS, SECTORS, cesId, lausId, opportunities, parseBlsFlat, parseQcewStates, pctChange, qcewCandidates, scoreStates,
  type MetricKey, type Obs, type QcewState, type SectorContext,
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
/** QCEW industry codes to fetch: private total (10) plus every sector. */
const QCEW_CODES = ["10", ...SECTORS.flatMap((s) => (s.qcew ? [s.qcew] : []))];
/** Extra CES supersector flat files (base files above already cover nonfarm, manufacturing and transportation & utilities). */
const CES_SECTOR_FILES = SECTORS.flatMap((s) => (s.ces ? [s.ces] : []));

let lastGood: { at: number; body: Record<string, unknown> } | null = null;

/** One retry after 1.5 s: QCEW occasionally drops single connections under parallel load. */
async function text(url: string, ms = 30_000, tries = 2): Promise<string> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(ms), cache: "no-store" });
      if (!r.ok) throw new Error(`${new URL(url).pathname.split("/").pop()} HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((res) => setTimeout(res, 1_500));
    }
  }
}

/** Runs tasks with at most `n` in flight, so BLS sees a bounded number of parallel downloads. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

async function qcew(errors: string[]): Promise<{ year: number; qtr: number; data: Record<string, Map<string, QcewState>> }> {
  for (const { year, qtr } of qcewCandidates(new Date())) {
    const probe = await fetch(`${QCEW_API}/${year}/${qtr}/industry/10.csv`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
    if (!probe.ok) continue;
    const data: Record<string, Map<string, QcewState>> = { "10": parseQcewStates(await probe.text()) };
    await pool(QCEW_CODES.slice(1), 6, async (code) => {
      try { data[code] = parseQcewStates(await text(`${QCEW_API}/${year}/${qtr}/industry/${code}.csv`)); }
      catch (e) { errors.push(`QCEW ${code}: ${e instanceof Error ? e.message : String(e)}`); }
    });
    return { year, qtr, data };
  }
  throw new Error("no QCEW quarter found in the last 6 quarters");
}

const latestPeriod = (m: Map<string, Obs>) => [...m.values()].map((o) => o.period).sort().at(-1) ?? "";

async function build() {
  const errors: string[] = [];
  const settle = async <T,>(label: string, p: Promise<T>): Promise<T | null> => p.catch((e) => { errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`); return null; });
  const flat = (label: string, url: string, ids: string[]) => settle(label, text(url).then((t) => parseBlsFlat(t, new Set(ids))));
  const [[laus, nonfarm, mfg, transUtil, ...sectorCes], q] = await Promise.all([
    pool(
      [
        () => flat("LAUS", FILES.laus, COMPARED.flatMap((s) => [lausId(s.fips, "03"), lausId(s.fips, "08")])),
        () => flat("CES nonfarm", FILES.nonfarm, COMPARED.map((s) => cesId(s.fips, "00000000"))),
        () => flat("CES manufacturing", FILES.mfg, COMPARED.map((s) => cesId(s.fips, "30000000"))),
        () => flat("CES transportation", FILES.transUtil, COMPARED.map((s) => cesId(s.fips, "43000000"))),
        ...CES_SECTOR_FILES.map((c) => () => flat(`CES ${c.label}`, `${BLS_FLAT}/sm/${c.file}`, COMPARED.map((s) => cesId(s.fips, c.code)))),
      ],
      4,
      (f) => f(),
    ),
    settle("QCEW", qcew(errors)),
  ]);
  if (!laus && !nonfarm && !mfg && !transUtil && !q && sectorCes.every((x) => !x)) throw new Error(errors.join("; "));
  const cesByCode = new Map(CES_SECTOR_FILES.map((c, i) => [c.code, sectorCes[i]]));
  const rows = COMPARED.map((s) => {
    const qs = (code: string) => q?.data[code]?.get(s.fips);
    const metrics: Partial<Record<MetricKey, number | null>> = {
      unempRate: laus?.get(lausId(s.fips, "03"))?.value ?? null,
      lfpr: laus?.get(lausId(s.fips, "08"))?.value ?? null,
      nonfarm12m: pctChange(nonfarm?.get(cesId(s.fips, "00000000"))),
      mfg12m: pctChange(mfg?.get(cesId(s.fips, "30000000"))),
      transUtil12m: pctChange(transUtil?.get(cesId(s.fips, "43000000"))),
      twEmpYoY: qs("48_49")?.empYoYPct ?? null,
      twLq: qs("48_49")?.lq ?? null,
      mfgEmpYoY: qs("31_33")?.empYoYPct ?? null,
      mfgLq: qs("31_33")?.lq ?? null,
      hcEmpYoY: qs("62")?.empYoYPct ?? null,
      hcLq: qs("62")?.lq ?? null,
      avgWeeklyWage: qs("10")?.avgWeeklyWage ?? null,
    };
    for (const sec of SECTORS) {
      if (sec.qcew) {
        const v = qs(sec.qcew);
        if (!sec.aliases?.yoy) metrics[`${sec.id}:yoy`] = v?.empYoYPct ?? null;
        if (!sec.aliases?.lq) metrics[`${sec.id}:lq`] = v?.lq ?? null;
        metrics[`${sec.id}:wage`] = v?.avgWeeklyWage ?? null;
      }
      if (sec.ces && !sec.aliases?.ces12m) metrics[`${sec.id}:ces12m`] = pctChange(cesByCode.get(sec.ces.code)?.get(cesId(s.fips, sec.ces.code)) ?? undefined);
    }
    const context: SectorContext = { total: { jobs: qs("10")?.employment ?? null, wage: qs("10")?.avgWeeklyWage ?? null } };
    for (const sec of SECTORS) if (sec.qcew) context[sec.id] = { jobs: qs(sec.qcew)?.employment ?? null, wage: qs(sec.qcew)?.avgWeeklyWage ?? null };
    return { ...s, metrics, context };
  });
  const scored = scoreStates(rows);
  const cesPeriod = [nonfarm, mfg, transUtil, ...sectorCes].filter((m): m is Map<string, Obs> => !!m).map(latestPeriod).sort().at(-1) ?? "";
  const periods = { LAUS: laus ? latestPeriod(laus) : "", CES: cesPeriod, QCEW: q ? `${q.year} Q${q.qtr}` : "" };
  return {
    retrievedAt: new Date().toISOString(),
    metrics: METRICS,
    states: scored,
    opportunities: opportunities(scored, periods),
    sources: [
      { id: "LAUS", name: "BLS Local Area Unemployment Statistics, seasonally adjusted", period: periods.LAUS, url: "https://www.bls.gov/lau/", file: FILES.laus },
      { id: "CES", name: "BLS Current Employment Statistics (State and Metro), seasonally adjusted", period: periods.CES, url: "https://www.bls.gov/sae/", file: `${BLS_FLAT}/sm/` },
      { id: "QCEW", name: "BLS Quarterly Census of Employment and Wages, private ownership, every NAICS sector", period: periods.QCEW, url: "https://www.bls.gov/cew/", file: QCEW_API },
    ],
    errors,
  };
}

/** Georgia vs the 50 states, DC and Puerto Rico on every pillar and NAICS sector from the latest BLS releases; refreshed every 6 h (BLS publishes monthly/quarterly). */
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
