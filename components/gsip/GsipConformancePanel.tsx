"use client";
import { useEffect, useState } from "react";

interface Feed { adapter: string; feedUrl: string; ingested: number; published: number; quarantined: number; quarantineRate: number; blocked: boolean; reasons: Record<string, number>; freshness: string; error?: string; ingestFreshness?: Record<string, number>; byDomain?: { domain: string; necUnresolvedRate: number; blocked: boolean }[]; datumMix?: { declared: number | null; offFraction: number; alert: boolean } }
interface Topo { id: string; label: string; code: number; native: string; evidence: string; url: string }
interface Report { retrievedAt: string; necNote: string; verticalDatumCodelist: number[]; quarantineBlockRate: number; topography: Topo[]; feeds: Feed[] }

const FRESH: Record<string, string> = { live: "#4ade80", partial: "#fbbf24", delayed: "#fbbf24", simulated: "#a78bfa", unavailable: "#f87171", reconstructed_estimate: "#94a3b8" };

/** GSIP/NAS conformance for the topography layer and the public feature stream; every state shown comes from /api/gsip/conformance. */
export default function GsipConformancePanel() {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/gsip/conformance").then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`))))
      .then((j) => { if (live) { setR(j); setErr(null); } }).catch((e) => live && setErr(e.message));
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return (
    <section className="glass-card rounded-lg border border-[#1e3a5f] p-3 space-y-2 text-[11px] text-[#cbd5e1]" data-testid="gsip-conformance">
      <div className="text-[10px] text-[#94a3b8]">GSIP/NAS CONFORMANCE · TOPOGRAPHY + FEATURE STREAM · UNCLASSIFIED PUBLIC DATA</div>
      {!r && !err && <div>Loading conformance…</div>}
      {err && <div className="text-[#f87171]">Conformance unavailable: {err}</div>}
      {r && (
        <>
          <div className="font-bold text-white">Topography vertical datums</div>
          {r.topography.map((t) => (
            <div key={t.id}>
              <a href={t.url} target="_blank" rel="noopener" className="text-[#38bdf8]">{t.label}</a> · code {t.code} · {t.native}
              <div className="text-[10px] text-[#64748b]">{t.evidence}</div>
            </div>
          ))}
          <div className="text-[10px] text-[#fbbf24]">Tiles that blend both sources are flagged per tile (X-GA-Terrain-Datum-Mixed); the NAVD88-to-EGM96 offset is not applied.</div>
          <div className="font-bold text-white pt-1">Feature stream</div>
          {r.feeds.map((f) => (
            <div key={f.adapter}>
              <span style={{ color: FRESH[f.freshness] ?? "#94a3b8" }}>{f.freshness.toUpperCase()}</span> · {f.adapter} · ingested {f.ingested} · published {f.published} · quarantined {f.quarantined} ({(f.quarantineRate * 100).toFixed(1)}%){f.blocked ? " · BLOCKED" : ""}
              {Object.entries(f.reasons).map(([k, v]) => <span key={k} className="text-[#94a3b8]"> · {k} {v}</span>)}
              {f.error && <span className="text-[#f87171]"> · {f.error}</span>}
              {f.ingestFreshness && <div className="text-[10px]">{Object.entries(f.ingestFreshness).map(([k, v]) => <span key={k} style={{ color: FRESH[k] }}>{k} {v} · </span>)}</div>}
              {f.datumMix && <div className="text-[10px]">Datum {f.datumMix.declared} · off-datum {(f.datumMix.offFraction * 100).toFixed(2)}%{f.datumMix.alert ? " · DATUM-MIX ALERT" : " · no mix alert"}</div>}
              {f.byDomain?.map((d) => <div key={d.domain} className="text-[10px]">{d.domain}: NEC unresolved {(d.necUnresolvedRate * 100).toFixed(1)}%{d.blocked ? " · domain publication BLOCKED" : ""}</div>)}
            </div>
          ))}
          <div className="text-[10px] text-[#94a3b8]">{r.necNote}</div>
          <div className="text-[10px] text-[#64748b]">Datum codelist {r.verticalDatumCodelist.join(", ")} · block above {(r.quarantineBlockRate * 100).toFixed(0)}% quarantine · retrieved {r.retrievedAt}</div>
        </>
      )}
    </section>
  );
}
