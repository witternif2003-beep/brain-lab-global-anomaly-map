/**
 * Georgia vs every other state on the three pillars, from keyless BLS releases:
 * - LAUS (unemployment rate, labour-force participation), monthly, seasonally adjusted.
 * - CES state employment (total nonfarm, manufacturing, transportation & utilities), monthly, seasonally adjusted.
 * - QCEW (private employment, year-over-year change and location quotient by sector), quarterly.
 * Values are BLS's published figures; only rankings and "ahead of Georgia" counts are derived here.
 */
import { JURISDICTION_REFERENCE } from './jurisdiction-cards/reference';

export const BLS_FLAT = 'https://download.bls.gov/pub/time.series';
export const QCEW_API = 'https://data.bls.gov/cew/data/api';

export const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};

/** 50 states, DC and Puerto Rico: the jurisdictions all three BLS programmes publish. */
export const COMPARED = Object.keys(STATE_NAMES).map((code) => ({ code, fips: JURISDICTION_REFERENCE[code].fips, name: STATE_NAMES[code] }));

export type MetricKey = 'unempRate' | 'lfpr' | 'nonfarm12m' | 'mfg12m' | 'transUtil12m' | 'twEmpYoY' | 'twLq' | 'mfgEmpYoY' | 'mfgLq' | 'hcEmpYoY' | 'hcLq' | 'avgWeeklyWage';
export type Pillar = 'logistics' | 'industrial' | 'workforce';

export interface MetricDef { key: MetricKey; label: string; unit: '%' | 'pp' | 'x' | '$'; pillar: Pillar; higherIsBetter: boolean | null; source: 'LAUS' | 'CES' | 'QCEW' }

/** `higherIsBetter: null` = shown but not scored (higher wages help workers and cost employers). */
export const METRICS: MetricDef[] = [
  { key: 'twEmpYoY', label: 'Transportation & warehousing jobs, 1-yr change', unit: '%', pillar: 'logistics', higherIsBetter: true, source: 'QCEW' },
  { key: 'twLq', label: 'Transportation & warehousing concentration (LQ)', unit: 'x', pillar: 'logistics', higherIsBetter: true, source: 'QCEW' },
  { key: 'transUtil12m', label: 'Transportation & utilities jobs, 12-mo change', unit: '%', pillar: 'logistics', higherIsBetter: true, source: 'CES' },
  { key: 'mfg12m', label: 'Manufacturing jobs, 12-mo change', unit: '%', pillar: 'industrial', higherIsBetter: true, source: 'CES' },
  { key: 'mfgEmpYoY', label: 'Manufacturing jobs, 1-yr change (QCEW)', unit: '%', pillar: 'industrial', higherIsBetter: true, source: 'QCEW' },
  { key: 'mfgLq', label: 'Manufacturing concentration (LQ)', unit: 'x', pillar: 'industrial', higherIsBetter: true, source: 'QCEW' },
  { key: 'unempRate', label: 'Unemployment rate', unit: '%', pillar: 'workforce', higherIsBetter: false, source: 'LAUS' },
  { key: 'lfpr', label: 'Labor-force participation', unit: '%', pillar: 'workforce', higherIsBetter: true, source: 'LAUS' },
  { key: 'nonfarm12m', label: 'Total nonfarm jobs, 12-mo change', unit: '%', pillar: 'workforce', higherIsBetter: true, source: 'CES' },
  { key: 'hcEmpYoY', label: 'Health care & social assistance jobs, 1-yr change', unit: '%', pillar: 'workforce', higherIsBetter: true, source: 'QCEW' },
  { key: 'hcLq', label: 'Health care concentration (LQ)', unit: 'x', pillar: 'workforce', higherIsBetter: null, source: 'QCEW' },
  { key: 'avgWeeklyWage', label: 'Average weekly private wage', unit: '$', pillar: 'workforce', higherIsBetter: null, source: 'QCEW' },
];

export interface Obs { period: string; value: number; prior: number | null; preliminary: boolean }

/**
 * Latest monthly observation per wanted series in a BLS time.series flat file (tab-separated: series_id, year, period, value,
 * footnote_codes), with the value 12 months earlier. M13 (annual average) rows are skipped.
 */
export function parseBlsFlat(text: string, wanted: Set<string>): Map<string, Obs> {
  const rows = new Map<string, Map<string, { v: number; p: boolean }>>();
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const id = line.slice(0, tab).trim();
    if (!wanted.has(id)) continue;
    const [, year, period, value, foot] = line.split('\t').map((s) => s.trim());
    if (!/^M(0[1-9]|1[0-2])$/.test(period)) continue;
    const v = Number(value);
    if (!Number.isFinite(v)) continue;
    let m = rows.get(id);
    if (!m) rows.set(id, (m = new Map()));
    m.set(`${year}-${period.slice(1)}`, { v, p: (foot ?? '').includes('P') });
  }
  const out = new Map<string, Obs>();
  for (const [id, m] of rows) {
    const latest = [...m.keys()].sort().at(-1)!;
    const [y, mo] = latest.split('-');
    const prior = m.get(`${Number(y) - 1}-${mo}`);
    out.set(id, { period: latest, value: m.get(latest)!.v, prior: prior ? prior.v : null, preliminary: m.get(latest)!.p });
  }
  return out;
}

export interface QcewState { empYoYPct: number | null; lq: number | null; avgWeeklyWage: number | null; employment: number | null }

/** Private-ownership (own_code 5) state rows of a QCEW industry CSV, keyed by state FIPS; third-month employment fields. */
export function parseQcewStates(csv: string): Map<string, QcewState> {
  const lines = csv.split('\n');
  const head = (lines[0] ?? '').split(',').map((h) => h.replace(/"/g, '').trim());
  const col = (n: string) => head.indexOf(n);
  const [ia, io, ie, iy, il, iw, id] = ['area_fips', 'own_code', 'month3_emplvl', 'oty_month3_emplvl_pct_chg', 'lq_month3_emplvl', 'avg_wkly_wage', 'disclosure_code'].map(col);
  const out = new Map<string, QcewState>();
  if (ia < 0 || io < 0) return out;
  const num = (s: string | undefined) => {
    const n = Number(s);
    return s !== undefined && s !== '' && Number.isFinite(n) ? n : null;
  };
  for (const line of lines.slice(1)) {
    const f = line.split(',').map((s) => s.replace(/"/g, '').trim());
    const m = /^(\d\d)000$/.exec(f[ia] ?? '');
    if (!m || f[io] !== '5') continue;
    if (id >= 0 && f[id] === 'N') { out.set(m[1], { empYoYPct: null, lq: null, avgWeeklyWage: null, employment: null }); continue; }
    out.set(m[1], { employment: num(f[ie]), empYoYPct: num(f[iy]), lq: num(f[il]), avgWeeklyWage: num(f[iw]) });
  }
  return out;
}

export const lausId = (fips: string, measure: '03' | '08') => `LASST${fips}00000000000${measure}`;
export const cesId = (fips: string, industry: '00000000' | '30000000' | '43000000') => `SMS${fips}00000${industry}01`;

export const pctChange = (o: Obs | undefined): number | null =>
  o && o.prior !== null && o.prior !== 0 ? Math.round(((o.value - o.prior) / o.prior) * 1000) / 10 : null;

export interface StateRow { code: string; name: string; fips: string; metrics: Partial<Record<MetricKey, number | null>>; ranks: Partial<Record<MetricKey, number>>; aheadOfGeorgia: Record<Pillar, { ahead: number; compared: number }> }

/** Ranks every scored and unscored metric (1 = best, or highest when unscored) and counts metrics where each state beats Georgia. */
export function scoreStates(rows: Omit<StateRow, 'ranks' | 'aheadOfGeorgia'>[]): StateRow[] {
  const ga = rows.find((r) => r.code === 'GA');
  const ranked = rows.map((r) => ({ ...r, ranks: {} as StateRow['ranks'], aheadOfGeorgia: { logistics: { ahead: 0, compared: 0 }, industrial: { ahead: 0, compared: 0 }, workforce: { ahead: 0, compared: 0 } } }));
  for (const m of METRICS) {
    const have = ranked.filter((r) => typeof r.metrics[m.key] === 'number');
    have.sort((a, b) => (m.higherIsBetter === false ? a.metrics[m.key]! - b.metrics[m.key]! : b.metrics[m.key]! - a.metrics[m.key]!));
    have.forEach((r, i) => { r.ranks[m.key] = i > 0 && have[i - 1].metrics[m.key] === r.metrics[m.key] ? have[i - 1].ranks[m.key]! : i + 1; });
    const g = ga?.metrics[m.key];
    if (m.higherIsBetter === null || typeof g !== 'number') continue;
    for (const r of have) {
      if (r.code === 'GA') continue;
      const v = r.metrics[m.key]!;
      r.aheadOfGeorgia[m.pillar].compared++;
      if (m.higherIsBetter ? v > g : v < g) r.aheadOfGeorgia[m.pillar].ahead++;
    }
  }
  return ranked;
}

/** Latest QCEW quarter to try first: BLS publishes about 5-6 months after the quarter ends. */
export function qcewCandidates(now: Date, n = 6): { year: number; qtr: number }[] {
  let y = now.getUTCFullYear();
  let q = Math.floor(now.getUTCMonth() / 3) + 1;
  const out: { year: number; qtr: number }[] = [];
  for (let i = 0; i < n; i++) {
    q--;
    if (q === 0) { q = 4; y--; }
    out.push({ year: y, qtr: q });
  }
  return out;
}

const ACTIONS: Record<MetricKey, string> = {
  twEmpYoY: 'Pitch distribution, 3PL and port-dependent shippers on faster logistics hiring',
  twLq: 'Market the deeper logistics labour pool to site selectors weighing Savannah-area sites',
  transUtil12m: 'Lead with recent transportation & utilities job gains in freight and data-centre prospecting',
  mfg12m: 'Target Georgia-based manufacturers and suppliers with expansion offers backed by faster factory hiring',
  mfgEmpYoY: 'Use the stronger year-on-year factory employment trend in supplier-park and EV/battery pitches',
  mfgLq: 'Sell the larger manufacturing workforce share to plants that need experienced production labour',
  unempRate: 'Pitch available labour: fewer competing employers chasing each hire is a cost advantage',
  lfpr: 'Pitch a larger active labour force to employers struggling to staff Georgia sites',
  nonfarm12m: 'Lead headquarters and relocation pitches with faster overall job growth',
  hcEmpYoY: 'Recruit health systems and clinicians with faster health-care hiring',
  hcLq: '',
  avgWeeklyWage: '',
};

export interface Opportunity { state: string; name: string; pillar: Pillar; metric: MetricKey; label: string; unit: MetricDef['unit']; value: number; georgia: number; gap: number; period: string; source: MetricDef['source']; action: string }

/** One card per scored metric where a state beats Georgia, largest gap (in that metric's own units) first within each state. */
export function opportunities(rows: StateRow[], periods: Record<MetricDef['source'], string>): Opportunity[] {
  const ga = rows.find((r) => r.code === 'GA');
  if (!ga) return [];
  const out: Opportunity[] = [];
  for (const r of rows) {
    if (r.code === 'GA') continue;
    for (const m of METRICS) {
      const v = r.metrics[m.key];
      const g = ga.metrics[m.key];
      if (m.higherIsBetter === null || typeof v !== 'number' || typeof g !== 'number') continue;
      const gap = m.higherIsBetter ? v - g : g - v;
      if (gap <= 0) continue;
      out.push({ state: r.code, name: r.name, pillar: m.pillar, metric: m.key, label: m.label, unit: m.unit, value: v, georgia: g, gap: Math.round(gap * 100) / 100, period: periods[m.source], source: m.source, action: ACTIONS[m.key] });
    }
  }
  return out;
}
