"use client";

import React, { useEffect, useState } from "react";
import { Users } from "lucide-react";
import type { VisitorTally as Tally } from "../lib/visitor-tally";

type Data = Tally & { retrievedAt: string; stale?: boolean; staleError?: string };
type State = { status: "loading" } | { status: "error"; error: string; last?: Data } | { status: "ok"; data: Data };
const REFRESH_MS = 60_000;
const RETRY_MS = [5_000, 15_000, 30_000];
const LAST_KEY = "ga-visitor-tally";

function readLast(): Data | undefined {
  try {
    const d = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as Data | null;
    return d && Array.isArray(d.windows) && typeof d.retrievedAt === "string" ? d : undefined;
  } catch {
    return undefined;
  }
}

/** Visitor counts for the site from PostHog, refreshed every minute. */
export default function VisitorTally() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async (attempt = 0) => {
      clearTimeout(retry);
      try {
        const r = await fetch("/api/visitors", { signal: AbortSignal.timeout(35_000) });
        const d = await r.json();
        if (!r.ok || d.error) throw new Error(d.error ?? `HTTP ${r.status}`);
        try { localStorage.setItem(LAST_KEY, JSON.stringify(d)); } catch { /* storage unavailable */ }
        if (alive) setState({ status: "ok", data: d });
      } catch (err) {
        if (!alive) return;
        setState({ status: "error", error: err instanceof Error ? err.message : String(err), last: readLast() });
        if (attempt < RETRY_MS.length) retry = setTimeout(() => void load(attempt + 1), RETRY_MS[attempt]);
      }
    };
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => { alive = false; clearInterval(t); clearTimeout(retry); };
  }, []);

  const shown = state.status === "ok" ? state.data : state.status === "error" ? state.last : undefined;
  const asOf = shown ? new Date(shown.retrievedAt).toLocaleTimeString() : "";
  return (
    <div id="visitor-tally" className="w-full rounded-2xl bg-[#050b16]/90 border border-[#00e5ff]/40 p-4 font-mono text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[12px] font-extrabold tracking-widest text-[#00e5ff] uppercase">
          <Users className="w-4 h-4" /> Visitor tally
        </h3>
        <span className="text-[10px] text-slate-500">
          {state.status === "ok" && !state.data.stale ? `PostHog · updated ${asOf}` : shown ? `PostHog · last counts from ${asOf}` : state.status === "loading" ? "Loading…" : "PostHog unavailable"}
        </span>
      </div>
      {state.status === "error" && (shown
        ? <div className="text-[11px] text-amber-300">PostHog didn&apos;t answer ({state.error}); showing the last counts, retrying.</div>
        : <div className="text-[11px] text-rose-400">Visitor data unavailable: {state.error}. Retrying.</div>)}
      {state.status === "ok" && state.data.stale && <div className="text-[11px] text-amber-300">PostHog didn&apos;t answer ({state.data.staleError}); showing the last counts.</div>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {(shown ? shown.windows : [{ key: "day", label: "24 HOURS" }, { key: "week", label: "7 DAYS" }, { key: "month", label: "30 DAYS" }]).map((w) => (
          <div key={w.key} className="rounded-xl border border-white/10 bg-black/30 p-2">
            <div className="text-[10px] text-slate-500">{w.label}</div>
            <div className="text-[15px] font-black text-white">{"visitors" in w ? w.visitors.toLocaleString() : "—"} <span className="text-[10px] font-normal text-slate-400">visitors</span></div>
            <div className="text-[11px] text-slate-300">{"pageviews" in w ? w.pageviews.toLocaleString() : "—"} page views</div>
          </div>
        ))}
        <div className="rounded-xl border border-white/10 bg-black/30 p-2">
          <div className="text-[10px] text-slate-500">ALL TIME</div>
          <div className="text-[15px] font-black text-white">{shown ? shown.allTimeVisitors.toLocaleString() : "—"} <span className="text-[10px] font-normal text-slate-400">visitors</span></div>
          <div className="text-[11px] text-slate-300">{shown ? `${shown.allTimePageviews.toLocaleString()} page views` : "— page views"}</div>
        </div>
      </div>
      <div className="text-[10px] text-slate-500">Unique visitors are PostHog persons (one per browser). PostHog filters known bots. Counts include the site owner&apos;s and test visits.</div>
    </div>
  );
}
