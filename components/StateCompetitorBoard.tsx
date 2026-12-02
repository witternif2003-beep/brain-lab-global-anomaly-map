"use client";
import React, { useEffect, useMemo, useState } from "react";
import { briefFor, PILLARS, pillarsOf, sectorStatuses, type MetricDef, type Opportunity, type Pillar, type SectorStatus, type StateRow } from "../lib/state-competitors";

interface Source { id: string; name: string; period: string; url: string; file: string }
interface Board { retrievedAt: string; metrics: MetricDef[]; states: StateRow[]; opportunities: Opportunity[]; sources: Source[]; errors: string[]; stale?: boolean; staleError?: string }

const LAST_KEY = "ga-state-competitors";
type View = Pillar | "all";
const ORIGINAL = PILLARS.slice(0, 3);
const SECTOR_PILLARS = PILLARS.slice(3);

const fmt = (v: number | null | undefined, unit: MetricDef["unit"]) =>
  typeof v !== "number" ? "n/a" : unit === "$" ? `$${Math.round(v).toLocaleString()}` : unit === "x" ? `${v.toFixed(2)}×` : `${v.toFixed(1)}%`;
const gapFmt = (o: Opportunity) => (o.unit === "$" ? `$${o.gap}` : o.unit === "x" ? `+${o.gap.toFixed(2)}×` : `${o.gap.toFixed(1)} pts`);

/** Live Georgia-vs-states board from /api/state-competitors (BLS LAUS, CES and QCEW). Added below the original pillar matrix. */
export default function StateCompetitorBoard() {
  const [data, setData] = useState<Board | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fromDevice, setFromDevice] = useState(false);
  const [pillar, setPillar] = useState<View>("logistics");
  const [state, setState] = useState<string>("ALL");

  useEffect(() => {
    let alive = true;
    try {
      const saved = localStorage.getItem(LAST_KEY);
      if (saved) { setData(JSON.parse(saved)); setFromDevice(true); }
    } catch { /* storage unavailable */ }
    const load = async (attempt = 0) => {
      try {
        const r = await fetch("/api/state-competitors", { signal: AbortSignal.timeout(65_000) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        if (!alive) return;
        setData(j); setErr(null); setFromDevice(false);
        try { localStorage.setItem(LAST_KEY, JSON.stringify(j)); } catch { /* quota */ }
      } catch (e) {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : String(e));
        if (attempt < 3) setTimeout(() => load(attempt + 1), [5_000, 15_000, 30_000][attempt]);
      }
    };
    load();
    const id = setInterval(() => load(), 30 * 60_000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const ga = data?.states.find((s) => s.code === "GA");
  const defs = useMemo(() => new Map((data?.metrics ?? []).map((m) => [m.key, m])), [data]);
  const inView = (m: MetricDef | undefined) => !!m && (pillar === "all" || pillarsOf(m).includes(pillar));
  const metrics = useMemo(() => (pillar === "all" ? [] : (data?.metrics ?? []).filter((m) => pillarsOf(m).includes(pillar))), [data, pillar]);
  const cards = useMemo(() => {
    const all = (data?.opportunities ?? []).filter((o) => inView(defs.get(o.metric)) && (state === "ALL" || o.state === state));
    return all.sort((a, b) => b.gap / Math.max(Math.abs(b.georgia), 1) - a.gap / Math.max(Math.abs(a.georgia), 1)).slice(0, state === "ALL" ? 24 : 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, defs, pillar, state]);
  const tally = (s: StateRow) => (pillar === "all" ? s.aheadAll : s.aheadOfGeorgia[pillar]) ?? { ahead: 0, compared: 0 };
  const leaders = useMemo(
    () => [...(data?.states ?? [])].filter((s) => s.code !== "GA").sort((a, b) => tally(b).ahead - tally(a).ahead || a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, pillar],
  );
  const statuses = useMemo(() => (data ? sectorStatuses(data.states) : []), [data]);
  const criticals = statuses.filter((s) => s.level === "critical").length;
  const statusBySector = useMemo(() => new Map(statuses.map((s) => [s.sector, s])), [statuses]);
  const gaScored = useMemo(() => (data?.metrics ?? []).filter((m) => m.higherIsBetter !== null && typeof ga?.metrics[m.key] === "number"), [data, ga]);
  const gaTop10 = gaScored.filter((m) => (ga?.ranks[m.key] ?? 99) <= 10).length;

  return (
    <section className="glass-panel rounded-2xl border border-white/10 p-4 sm:p-6 space-y-4" aria-label="Live state competitor board">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] text-[#38bdf8] tracking-widest">ADDED · LIVE BLS DATA · ALL 50 STATES + DC + PUERTO RICO · {PILLARS.length} PILLARS</div>
          <h2 className="text-white font-bold text-base sm:text-lg">Competitor opportunity board: where each state beats Georgia</h2>
          <p className="text-[#94a3b8] text-xs mt-1">
            Computed from the newest U.S. Bureau of Labor Statistics releases. BLS publishes monthly (jobs, unemployment) and quarterly (industry
            employment, wages); this board checks for new releases every 6 hours. Actions are rule-based suggestions tied to each measured gap, not forecasts.
          </p>
        </div>
        <div className="text-right text-[10px] text-[#94a3b8]">
          {data ? <>Retrieved {new Date(data.retrievedAt).toLocaleString()}</> : err ? null : "Loading BLS releases…"}
          {data?.stale && <div className="text-[#f59e0b]">Showing last good data: {data.staleError}</div>}
          {fromDevice && err && <div className="text-[#f59e0b]">Showing counts saved on this device: {err}</div>}
          {!data && err && <div className="text-[#f43f5e]">BLS data unavailable: {err} (retrying)</div>}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button onClick={() => setPillar("all")} className={`px-3 py-1.5 rounded-lg text-xs border ${pillar === "all" ? "border-[#38bdf8] text-[#38bdf8] bg-[#38bdf8]/10" : "border-white/10 text-[#94a3b8]"}`}>
          Whole economy
        </button>
        {ORIGINAL.map((p) => (
          <button key={p.id} onClick={() => setPillar(p.id)} className={`px-3 py-1.5 rounded-lg text-xs border ${pillar === p.id ? "border-[#38bdf8] text-[#38bdf8] bg-[#38bdf8]/10" : "border-white/10 text-[#94a3b8]"}`}>
            {p.label}
          </button>
        ))}
        <select value={SECTOR_PILLARS.some((p) => p.id === pillar) ? pillar : ""} onChange={(e) => e.target.value && setPillar(e.target.value as Pillar)} className={`px-2 py-1.5 rounded-lg text-xs bg-[#0b1220] border ${SECTOR_PILLARS.some((p) => p.id === pillar) ? "border-[#38bdf8] text-[#38bdf8]" : "border-white/10 text-white"}`} aria-label="Industry pillar">
          <option value="">Industry pillars ({SECTOR_PILLARS.length})…</option>
          {SECTOR_PILLARS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <select value={state} onChange={(e) => setState(e.target.value)} className="px-2 py-1.5 rounded-lg text-xs bg-[#0b1220] border border-white/10 text-white" aria-label="Competitor state">
          <option value="ALL">All competitor states</option>
          {(data?.states ?? []).filter((s) => s.code !== "GA").map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
      </div>

      {statuses.length > 0 && (
        <div className="space-y-2">
          <div className="text-[10px] text-[#94a3b8]">
            GEORGIA SECTOR STATUS · ALL {statuses.length - 1} SECTORS + WHOLE ECONOMY · {criticals} CRITICAL VULNERABILITY{criticals === 1 ? "" : "IES"} ACTIVE
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {statuses.map((s) => <StatusCard key={s.sector} s={s} onSelect={() => setPillar(s.pillar)} />)}
          </div>
          <details className="text-[10px] text-[#64748b]">
            <summary className="cursor-pointer text-[#94a3b8]">How each status is decided (thresholds, no judgement)</summary>
            <ul className="list-disc pl-4 mt-1 space-y-0.5">
              <li><span className="text-[#f43f5e]">Critical vulnerability active</span>: Georgia&apos;s sector jobs fell over the year <em>and</em> Georgia is in the bottom quarter of the states BLS published.</li>
              <li><span className="text-[#f59e0b]">Watch</span>: jobs fell, or Georgia is in the bottom half.</li>
              <li><span className="text-[#10b981]">Stable</span>: neither applies.</li>
              <li><span className="text-[#94a3b8]">Not published</span>: BLS suppressed or has not released the value for Georgia. Never read as zero.</li>
              <li>Each status describes the newest BLS release only. It is not a forecast, a cause, or a measure of a sector&apos;s health beyond employment.</li>
            </ul>
          </details>
        </div>
      )}

      {ga && pillar === "all" && (
        <div className="glass-card rounded-lg border border-white/10 p-2.5 text-xs text-[#cbd5e1]">
          Georgia ranks in the top 10 on {gaTop10} of {gaScored.length} scored measures across all {PILLARS.length} pillars. Cards below are the largest gaps anywhere in the economy.
        </div>
      )}

      {ga && pillar !== "all" && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {metrics.map((m) => (
            <div key={m.key} className="glass-card rounded-lg border border-white/10 p-2.5">
              <div className="text-[10px] text-[#94a3b8]">Georgia · {m.label}</div>
              <div className="text-white font-bold text-sm">{fmt(ga.metrics[m.key], m.unit)}</div>
              <div className="text-[10px] text-[#64748b]">Rank {ga.ranks[m.key] ?? "n/a"} of {data!.states.filter((s) => typeof s.metrics[m.key] === "number").length} · {m.source}</div>
            </div>
          ))}
        </div>
      )}

      <div>
        <div className="text-[10px] text-[#94a3b8] mb-2">TOP OPPORTUNITIES ({cards.length} shown, largest gap relative to Georgia first)</div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
          {cards.map((o) => (
            <div key={`${o.state}-${o.metric}`} className="glass-card rounded-lg border border-white/10 p-3 space-y-1">
              <div className="flex justify-between text-xs"><span className="text-white font-bold">{o.name}</span><span className="text-[#10b981]">{gapFmt(o)} ahead</span></div>
              <div className="text-[11px] text-[#cbd5e1]">{o.label}: {fmt(o.value, o.unit)} vs Georgia {fmt(o.georgia, o.unit)}</div>
              <GeorgiaStatus s={statusBySector.get(o.sector ?? "total")} />
              <div className="text-[11px] text-[#38bdf8]">{o.action}</div>
              <div className="text-[10px] text-[#64748b]">BLS {o.source} · {o.period}</div>
              <OpportunityBrief o={o} />
            </div>
          ))}
          {data && cards.length === 0 && <div className="text-xs text-[#94a3b8]">No state beats Georgia on the measured metrics here.</div>}
        </div>
      </div>

      <details className="text-xs">
        <summary className="cursor-pointer text-[#94a3b8]">All states, {pillar === "all" ? "whole economy" : "this pillar"} ({leaders.length}) · measures ahead of Georgia</summary>
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-[11px]">
            <thead><tr className="text-[#94a3b8] text-left"><th className="p-1">State</th><th className="p-1">Ahead</th>{metrics.map((m) => <th key={m.key} className="p-1">{m.label}</th>)}</tr></thead>
            <tbody>
              {ga && <tr className="text-[#f59e0b]"><td className="p-1">Georgia</td><td className="p-1">—</td>{metrics.map((m) => <td key={m.key} className="p-1">{fmt(ga.metrics[m.key], m.unit)}</td>)}</tr>}
              {leaders.map((s) => (
                <tr key={s.code} className="text-[#cbd5e1] border-t border-white/5">
                  <td className="p-1">{s.name}</td>
                  <td className="p-1">{tally(s).ahead}/{tally(s).compared}</td>
                  {metrics.map((m) => <td key={m.key} className="p-1">{fmt(s.metrics[m.key], m.unit)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {data && (
        <div className="text-[10px] text-[#64748b] space-y-0.5">
          {data.sources.map((s) => (
            <div key={s.id}><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a> · latest period {s.period || "unavailable"}</div>
          ))}
          {data.errors.length > 0 && <div className="text-[#f59e0b]">Partial data: {data.errors.join("; ")}</div>}
          <div>n/a = not published or suppressed by BLS for that state; never counted as zero. P = preliminary values may be revised.</div>
        </div>
      )}
    </section>
  );
}

const STATUS_TONE: Record<SectorStatus["level"], string> = {
  critical: "text-[#f43f5e] border-[#f43f5e]/40",
  watch: "text-[#f59e0b] border-[#f59e0b]/30",
  stable: "text-[#10b981] border-[#10b981]/30",
  nodata: "text-[#94a3b8] border-white/10",
};

function StatusCard({ s, onSelect }: { s: SectorStatus; onSelect: () => void }) {
  return (
    <button onClick={onSelect} className={`glass-card rounded-lg border p-2.5 text-left space-y-1 ${STATUS_TONE[s.level]}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-white text-[11px] font-bold">{s.label}</span>
        <span className="text-[10px] whitespace-nowrap">{s.status}</span>
      </div>
      <div className="text-[10px] text-[#cbd5e1]">{s.why}</div>
      {s.level !== "nodata" && <div className="text-[10px] text-[#64748b]">BLS {s.source} · data grade [A] · {s.statesAhead} states ahead of Georgia on this measure</div>}
    </button>
  );
}

/** Georgia's own status in the card's sector: the same badge for every competitor state, from Georgia's BLS figures only. */
function GeorgiaStatus({ s }: { s?: SectorStatus }) {
  if (!s) return null;
  return (
    <div className={`text-[10px] rounded border px-1.5 py-0.5 ${STATUS_TONE[s.level]}`}>
      <span className="font-bold">Georgia status: {s.status}</span>
      {s.level !== "nodata" && <> · {s.metricLabel} {s.value! > 0 ? "+" : ""}{s.value}% · rank {s.rank} of {s.compared} (BLS {s.source})</>}
    </div>
  );
}

function OpportunityBrief({ o }: { o: Opportunity }) {
  const b = briefFor(o);
  const tone = b.strength === "Strong" ? "text-[#10b981]" : b.strength === "Moderate" ? "text-[#f59e0b]" : "text-[#94a3b8]";
  return (
    <details className="text-[11px] text-[#cbd5e1]">
      <summary className="cursor-pointer text-[#94a3b8]">Full brief · <span className={tone}>{b.strength} gap</span> · data grade [{b.dataGrade}]</summary>
      <div className="mt-1 space-y-1">
        <div><span className="text-[#94a3b8]">Evidence: </span>{b.why}</div>
        <div><span className="text-[#94a3b8]">Target: </span>{b.target}</div>
        {b.scale && <div><span className="text-[#94a3b8]">Scale: </span>{b.scale}</div>}
        {b.payroll && <div><span className="text-[#94a3b8]">Payroll: </span>{b.payroll}</div>}
        <ol className="list-decimal pl-4 space-y-0.5">{[...b.steps, ...b.more].map((s) => <li key={s}>{s}</li>)}</ol>
        <div><span className="text-[#94a3b8]">Track: </span>{b.kpi}</div>
        <div><span className="text-[#94a3b8]">Official data to pull: </span>{b.datasets.map((d, i) => <span key={d.url}>{i > 0 && " · "}<a href={d.url} target="_blank" rel="noopener noreferrer" className="text-[#38bdf8] underline">{d.name}</a></span>)}</div>
        <ul className="list-disc pl-4 text-[10px] text-[#64748b]">{b.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
      </div>
    </details>
  );
}
