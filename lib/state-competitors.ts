/**
 * Georgia vs every other state on the three original pillars plus every NAICS sector, from keyless BLS releases:
 * - LAUS (unemployment rate, labour-force participation), monthly, seasonally adjusted.
 * - CES state employment (total nonfarm, manufacturing, transportation & utilities), monthly, seasonally adjusted.
 * - QCEW (private employment, year-over-year change and location quotient by sector), quarterly.
 * Values are BLS's published figures; only rankings and "ahead of Georgia" counts are derived here.
 */
import { JURISDICTION_REFERENCE } from './jurisdiction-cards/reference';
import { GEORGIA_SOURCES, PLAYBOOKS, type Dataset } from './sector-playbooks';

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

type BaseKey = 'unempRate' | 'lfpr' | 'nonfarm12m' | 'mfg12m' | 'transUtil12m' | 'twEmpYoY' | 'twLq' | 'mfgEmpYoY' | 'mfgLq' | 'hcEmpYoY' | 'hcLq' | 'avgWeeklyWage';
export type MetricKey = BaseKey | `${string}:${'yoy' | 'lq' | 'wage' | 'ces12m'}`;
export type Pillar = 'logistics' | 'industrial' | 'workforce' | `sector-${string}`;

export interface MetricDef { key: MetricKey; label: string; unit: '%' | 'pp' | 'x' | '$'; pillar: Pillar; higherIsBetter: boolean | null; source: 'LAUS' | 'CES' | 'QCEW'; action?: string; alsoIn?: Pillar[] }

/**
 * Every private NAICS sector (QCEW, own_code 5) plus government (CES only), each its own pillar. A CES supersector is attached to
 * one sector and labelled with its full supersector name. `aliases` reuse the original three pillars' metrics instead of duplicating them.
 */
export interface Sector { id: string; label: string; qcew?: string; ces?: { file: string; code: string; label: string }; aliases?: { yoy?: BaseKey; lq?: BaseKey; ces12m?: BaseKey } }
export const SECTORS: Sector[] = [
  { id: 'agriculture', label: 'Agriculture, forestry & fishing', qcew: '11' },
  { id: 'mining', label: 'Mining, quarrying, oil & gas', qcew: '21', ces: { file: 'sm.data.60.MiningAndLogging.Current', code: '10000000', label: 'Mining & logging' } },
  { id: 'utilities', label: 'Utilities', qcew: '22' },
  { id: 'construction', label: 'Construction', qcew: '23', ces: { file: 'sm.data.62.Construction.Current', code: '20000000', label: 'Construction' } },
  { id: 'manufacturing', label: 'Manufacturing', qcew: '31_33', aliases: { yoy: 'mfgEmpYoY', lq: 'mfgLq', ces12m: 'mfg12m' } },
  { id: 'wholesale', label: 'Wholesale trade', qcew: '42', ces: { file: 'sm.data.67.WholesaleTrade.Current', code: '41000000', label: 'Wholesale trade' } },
  { id: 'retail', label: 'Retail trade', qcew: '44_45', ces: { file: 'sm.data.68.RetailTrade.Current', code: '42000000', label: 'Retail trade' } },
  { id: 'transportation', label: 'Transportation & warehousing', qcew: '48_49', aliases: { yoy: 'twEmpYoY', lq: 'twLq', ces12m: 'transUtil12m' } },
  { id: 'information', label: 'Information, media & telecom', qcew: '51', ces: { file: 'sm.data.70.Information.Current', code: '50000000', label: 'Information' } },
  { id: 'finance', label: 'Finance & insurance', qcew: '52', ces: { file: 'sm.data.71.FinancialActivities.Current', code: '55000000', label: 'Financial activities (incl. real estate)' } },
  { id: 'realestate', label: 'Real estate & rental', qcew: '53' },
  { id: 'professional', label: 'Professional, scientific & technical', qcew: '54', ces: { file: 'sm.data.72.ProfBusSrvc.Current', code: '60000000', label: 'Professional & business services' } },
  { id: 'management', label: 'Corporate headquarters (management of companies)', qcew: '55' },
  { id: 'admin', label: 'Administrative & support services', qcew: '56' },
  { id: 'education', label: 'Private education', qcew: '61', ces: { file: 'sm.data.73.EduHealthSrvc.Current', code: '65000000', label: 'Private education & health services' } },
  { id: 'healthcare', label: 'Health care & social assistance', qcew: '62', aliases: { yoy: 'hcEmpYoY', lq: 'hcLq' } },
  { id: 'arts', label: 'Arts, entertainment & recreation', qcew: '71', ces: { file: 'sm.data.74.LeisureAndHospitality.Current', code: '70000000', label: 'Leisure & hospitality' } },
  { id: 'food', label: 'Accommodation & food services', qcew: '72' },
  { id: 'other', label: 'Other services', qcew: '81', ces: { file: 'sm.data.75.OtherServices.Current', code: '80000000', label: 'Other services' } },
  { id: 'government', label: 'Government (federal, state & local)', ces: { file: 'sm.data.76.Government.Current', code: '90000000', label: 'Government' } },
];

export const PILLARS: { id: Pillar; label: string }[] = [
  { id: 'logistics', label: 'Pillar I · Logistics' },
  { id: 'industrial', label: 'Pillar II · Industrial base' },
  { id: 'workforce', label: 'Pillar III · Workforce & health care' },
  ...SECTORS.map((s) => ({ id: `sector-${s.id}` as Pillar, label: s.label })),
];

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
  ...SECTORS.flatMap((s): MetricDef[] => {
    const pillar = `sector-${s.id}` as Pillar;
    const lower = s.label.toLowerCase();
    const out: MetricDef[] = [];
    if (s.qcew && !s.aliases?.yoy) out.push({ key: `${s.id}:yoy`, label: `${s.label} jobs, 1-yr change (QCEW)`, unit: '%', pillar, higherIsBetter: true, source: 'QCEW', action: `Recruit ${lower} employers with faster sector hiring than Georgia` });
    if (s.qcew && !s.aliases?.lq) out.push({ key: `${s.id}:lq`, label: `${s.label} concentration (LQ)`, unit: 'x', pillar, higherIsBetter: true, source: 'QCEW', action: `Market the deeper ${lower} workforce to firms choosing between this state and Georgia` });
    if (s.ces && !s.aliases?.ces12m) out.push({ key: `${s.id}:ces12m`, label: `${s.ces.label} jobs, 12-mo change (CES)`, unit: '%', pillar, higherIsBetter: true, source: 'CES', action: `Lead ${s.ces.label.toLowerCase()} prospect pitches with faster recent hiring than Georgia` });
    if (s.qcew) out.push({ key: `${s.id}:wage`, label: `${s.label} average weekly wage`, unit: '$', pillar, higherIsBetter: null, source: 'QCEW' });
    return out;
  }),
];

for (const s of SECTORS) for (const k of Object.values(s.aliases ?? {})) {
  const m = METRICS.find((x) => x.key === k)!;
  (m.alsoIn ??= []).push(`sector-${s.id}` as Pillar);
}

/** Every pillar a metric is shown under (its own plus any sector pillar that reuses it). */
export const pillarsOf = (m: MetricDef): Pillar[] => [m.pillar, ...(m.alsoIn ?? [])];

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
export const cesId = (fips: string, industry: string) => `SMS${fips}00000${industry}01`;

export const pctChange = (o: Obs | undefined): number | null =>
  o && o.prior !== null && o.prior !== 0 ? Math.round(((o.value - o.prior) / o.prior) * 1000) / 10 : null;

/** QCEW private jobs and average weekly wage per sector id ('total' = all private industries), same quarter as the QCEW metrics. */
export type SectorContext = Record<string, { jobs: number | null; wage: number | null }>;

export interface StateRow { code: string; name: string; fips: string; metrics: Partial<Record<MetricKey, number | null>>; context?: SectorContext; ranks: Partial<Record<MetricKey, number>>; aheadOfGeorgia: Record<Pillar, { ahead: number; compared: number }>; aheadAll: { ahead: number; compared: number } }

/** Ranks every scored and unscored metric (1 = best, or highest when unscored) and counts metrics where each state beats Georgia. */
export function scoreStates(rows: Omit<StateRow, 'ranks' | 'aheadOfGeorgia' | 'aheadAll'>[]): StateRow[] {
  const ga = rows.find((r) => r.code === 'GA');
  const ranked = rows.map((r) => ({ ...r, ranks: {} as StateRow['ranks'], aheadOfGeorgia: Object.fromEntries(PILLARS.map((p) => [p.id, { ahead: 0, compared: 0 }])) as StateRow['aheadOfGeorgia'], aheadAll: { ahead: 0, compared: 0 } }));
  for (const m of METRICS) {
    const have = ranked.filter((r) => typeof r.metrics[m.key] === 'number');
    have.sort((a, b) => (m.higherIsBetter === false ? a.metrics[m.key]! - b.metrics[m.key]! : b.metrics[m.key]! - a.metrics[m.key]!));
    have.forEach((r, i) => { r.ranks[m.key] = i > 0 && have[i - 1].metrics[m.key] === r.metrics[m.key] ? have[i - 1].ranks[m.key]! : i + 1; });
    const g = ga?.metrics[m.key];
    if (m.higherIsBetter === null || typeof g !== 'number') continue;
    for (const r of have) {
      if (r.code === 'GA') continue;
      const v = r.metrics[m.key]!;
      const ahead = m.higherIsBetter ? v > g : v < g;
      for (const p of [...pillarsOf(m), 'all' as const]) {
        const c = p === 'all' ? r.aheadAll : r.aheadOfGeorgia[p];
        c.compared++;
        if (ahead) c.ahead++;
      }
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

const ACTIONS: Record<BaseKey, string> = {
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

export interface Opportunity { state: string; name: string; pillar: Pillar; metric: MetricKey; label: string; unit: MetricDef['unit']; value: number; georgia: number; gap: number; period: string; source: MetricDef['source']; action: string; stateRank?: number; georgiaRank?: number; compared?: number; sector?: string; stateJobs?: number | null; georgiaJobs?: number | null; stateWage?: number | null; georgiaWage?: number | null }

const BASE_SECTOR: Partial<Record<BaseKey, string>> = { twEmpYoY: 'transportation', twLq: 'transportation', transUtil12m: 'transportation', mfg12m: 'manufacturing', mfgEmpYoY: 'manufacturing', mfgLq: 'manufacturing', hcEmpYoY: 'healthcare', hcLq: 'healthcare' };

/** Sector id a metric belongs to, or 'total' for all-industry metrics. */
export const sectorOfMetric = (key: MetricKey): string => (key.includes(':') ? key.split(':')[0] : BASE_SECTOR[key as BaseKey] ?? 'total');

/** One card per scored metric where a state beats Georgia, largest gap (in that metric's own units) first within each state. */
export function opportunities(rows: StateRow[], periods: Record<MetricDef['source'], string>): Opportunity[] {
  const ga = rows.find((r) => r.code === 'GA');
  if (!ga) return [];
  const out: Opportunity[] = [];
  const counts = new Map(METRICS.map((m) => [m.key, rows.filter((r) => typeof r.metrics[m.key] === 'number').length]));
  for (const r of rows) {
    if (r.code === 'GA') continue;
    for (const m of METRICS) {
      const v = r.metrics[m.key];
      const g = ga.metrics[m.key];
      if (m.higherIsBetter === null || typeof v !== 'number' || typeof g !== 'number') continue;
      const gap = m.higherIsBetter ? v - g : g - v;
      if (gap <= 0) continue;
      out.push({ state: r.code, name: r.name, pillar: m.pillar, metric: m.key, label: m.label, unit: m.unit, value: v, georgia: g, gap: Math.round(gap * 100) / 100, period: periods[m.source], source: m.source, action: m.action ?? ACTIONS[m.key as BaseKey] ?? '', stateRank: r.ranks[m.key], georgiaRank: ga.ranks[m.key], compared: counts.get(m.key), ...contextFor(m.key, r, ga) });
    }
  }
  return out;
}

function contextFor(key: MetricKey, r: StateRow, ga: StateRow): Pick<Opportunity, 'sector' | 'stateJobs' | 'georgiaJobs' | 'stateWage' | 'georgiaWage'> {
  const sector = sectorOfMetric(key);
  const a = r.context?.[sector], g = ga.context?.[sector];
  return { sector, stateJobs: a?.jobs ?? null, georgiaJobs: g?.jobs ?? null, stateWage: a?.wage ?? null, georgiaWage: g?.wage ?? null };
}

type BriefKind = 'growth' | 'concentration' | 'unemployment' | 'participation';

const BASE_SUBJECT: Partial<Record<BaseKey, string>> = {
  twEmpYoY: 'transportation & warehousing', twLq: 'transportation & warehousing', transUtil12m: 'transportation & utilities',
  mfg12m: 'manufacturing', mfgEmpYoY: 'manufacturing', mfgLq: 'manufacturing', hcEmpYoY: 'health care & social assistance',
  nonfarm12m: 'all-industry',
};

/** Smallest gap treated as more than rounding noise; BLS sampling error for these series is not in the flat files, so this is a floor, not a significance test. */
const NARROW: Record<MetricDef['unit'], number> = { '%': 0.5, pp: 0.5, x: 0.05, $: 25 };

export interface Brief {
  strength: 'Strong' | 'Moderate' | 'Narrow';
  why: string;
  target: string;
  steps: string[];
  kpi: string;
  caveats: string[];
  dataGrade: 'A';
  /** Both states' QCEW private job counts in the sector, when published. */
  scale?: string;
  /** Average weekly wage comparison and derived payroll arithmetic, when both wages are published. */
  payroll?: string;
  subsectors: string[];
  compare: string[];
  datasets: Dataset[];
  /** Two further steps that turn the sector playbook into a specific prospect list and cost comparison. */
  more: string[];
}

/**
 * Deterministic recruiting brief for one opportunity card. Every number comes from the card's BLS values and ranks; the wording is a
 * rule-based template, not a forecast, a known plan by that state, or evidence that the steps work.
 */
export function briefFor(o: Opportunity): Brief {
  const key = o.metric;
  const [prefix, suffix] = key.includes(':') ? key.split(':') : [key, ''];
  const sector = SECTORS.find((s) => s.id === prefix);
  const kind: BriefKind = key === 'unempRate' ? 'unemployment' : key === 'lfpr' ? 'participation' : suffix === 'lq' || key.endsWith('Lq') ? 'concentration' : 'growth';
  const subject = (suffix === 'ces12m' ? sector?.ces?.label : sector?.label)?.toLowerCase() ?? BASE_SUBJECT[key as BaseKey] ?? 'all-industry';
  const n = o.compared ?? 0;
  const sr = o.stateRank, gr = o.georgiaRank;
  const unitTxt = o.unit === '%' && kind !== 'unemployment' && kind !== 'participation' ? ' percentage points' : o.unit === 'x' ? 'x' : o.unit === '$' ? ' dollars' : ' points';
  const narrow = o.gap < NARROW[o.unit];
  const strength: Brief['strength'] = narrow ? 'Narrow'
    : sr !== undefined && gr !== undefined && n > 0 && sr <= Math.ceil(n / 4) && gr > n / 2 ? 'Strong'
    : 'Moderate';
  const rankTxt = sr !== undefined && gr !== undefined && n > 0 ? ` ${o.name} ranks ${sr} of ${n}; Georgia ranks ${gr} of ${n}.` : '';
  const why = `${o.label}: ${o.name} ${o.value} vs Georgia ${o.georgia}, a gap of ${o.gap}${unitTxt} (BLS ${o.source}, ${o.period}).${rankTxt}`;
  const cadence = o.source === 'QCEW' ? 'quarterly' : 'monthly';
  const cite = `BLS ${o.source} ${o.period}`;
  const T: Record<BriefKind, { target: string; steps: string[]; kpi: string }> = {
    growth: {
      target: `${subject} employers choosing where to add jobs, especially firms with Georgia sites`,
      steps: [
        `Put the measured gap and both ranks on a one-page fact sheet, citing ${cite}.`,
        `List ${subject} firms with Georgia operations from public records (SEC 10-K property sections, the Georgia Secretary of State business registry, Georgia WARN notices) and send them the fact sheet.`,
        `Pair the pitch with ${o.name}'s own ${subject} training or incentive programme, after confirming on the state's official site that it exists and is funded.`,
      ],
      kpi: `The gap on the next ${cadence} ${o.source} release; treat it as a trend only if it stays positive for 2 releases in a row.`,
    },
    concentration: {
      target: `${subject} firms that need experienced workers and are comparing sites in ${o.name} and Georgia`,
      steps: [
        `Explain the LQ: ${o.value}x means ${subject} is ${o.value}× its U.S. share of ${o.name}'s private jobs, vs ${o.georgia}× in Georgia (${cite}).`,
        `Add county-level ${subject} LQs from the BLS QCEW data viewer to a site-selector packet so consultants can see where the labour pool is deepest.`,
        `Offer employer-led training or a recruiting partnership with local colleges in those counties, confirmed on the institutions' own sites.`,
      ],
      kpi: `The ${subject} LQ and private employment level on the next quarterly QCEW release.`,
    },
    unemployment: {
      target: 'Employers with hiring needs that are weighing labour availability and turnover',
      steps: [
        `Quote both rates and ranks (${cite}) in recruiting materials.`,
        `Show the state's labour force and employed counts from the same LAUS release so the rate is read in context.`,
        `Ask the state workforce agency for current job-seeker counts by occupation before promising a hiring timeline.`,
      ],
      kpi: 'The unemployment rate and labour-force level on the next monthly LAUS release.',
    },
    participation: {
      target: 'Employers struggling to staff Georgia sites that need a larger active labour force',
      steps: [
        `Quote both participation rates and ranks (${cite}).`,
        `Add the labour-force count from the same release to show the size of the pool, not just the rate.`,
        `Pair with the state's re-entry, apprenticeship or childcare programmes, confirmed on official state sites.`,
      ],
      kpi: 'Labour-force participation on the next monthly LAUS release.',
    },
  };
  const caveats = [
    o.source === 'CES' ? 'CES state data for the latest month is preliminary and revised the following month and at the annual benchmark.' : '',
    o.source === 'QCEW' ? 'QCEW covers private employers only here and is published about 5-6 months after the quarter ends.' : '',
    o.source === 'LAUS' ? 'LAUS state rates are model-based estimates and are revised at the annual benchmark.' : '',
    kind === 'growth' ? 'Percentage changes on a small job count can swing sharply; check the job level in the same BLS release before quoting it.' : '',
    kind === 'unemployment' ? 'A lower unemployment rate can also mean a tighter, harder labour market for employers.' : '',
    narrow ? `The gap is under ${NARROW[o.unit]}${o.unit === 'x' ? 'x' : o.unit === '$' ? ' dollars' : ' points'} and may be within BLS sampling error; no significance test is possible from the published file.` : '',
    'One release comparison; it shows where a state is ahead, not why, and is not a forecast.',
    'Steps are rule-based suggestions; their effect is unverified.',
  ].filter(Boolean);
  const pb = PLAYBOOKS[o.sector ?? sectorOfMetric(key)] ?? PLAYBOOKS.total;
  const int = (x: number) => Math.round(x).toLocaleString('en-US');
  const qcewTag = o.source === 'QCEW' ? o.period : 'the latest QCEW quarter';
  const scale = typeof o.stateJobs === 'number' && typeof o.georgiaJobs === 'number'
    ? `Private ${subject === 'all-industry' ? '' : `${subject} `}jobs (BLS QCEW, ${qcewTag}): ${o.name} ${int(o.stateJobs)} vs Georgia ${int(o.georgiaJobs)}.`
    : undefined;
  let payroll: string | undefined;
  if (typeof o.stateWage === 'number' && typeof o.georgiaWage === 'number') {
    const d = o.georgiaWage - o.stateWage;
    const yr = Math.abs(d) * 52;
    payroll = `Average weekly wage (BLS QCEW, ${qcewTag}): ${o.name} $${int(o.stateWage)} vs Georgia $${int(o.georgiaWage)}. ` + (d > 0
      ? `Derived: about $${int(yr)} less per worker per year in ${o.name}, or about $${int(yr * 100)} a year for a 100-job site, before benefits and taxes.`
      : d < 0
        ? `Derived: ${o.name} pays about $${int(yr)} more per worker per year, which can help recruit experienced workers away from Georgia employers but raises payroll cost.`
        : 'Equal average weekly wages.');
  }
  const more = [
    `Narrow the prospect list to these NAICS subsectors: ${pb.subsectors.join('; ')}. Use Census County Business Patterns for Georgia establishment counts by county and subsector, and SEC EDGAR filings for which listed companies report Georgia sites.`,
    `Build a side-by-side for ${pb.compare.join(', ')}, pulling ${o.name} and Georgia from the official datasets listed below; quote pay by occupation from BLS OEWS rather than the industry average.`,
  ];
  if (typeof o.stateWage === 'number' && typeof o.georgiaWage === 'number') caveats.splice(-2, 0, 'QCEW average wages mix every job in the sector, so a gap can reflect a different job mix rather than different pay for the same job.');
  const datasets = [...pb.datasets, ...GEORGIA_SOURCES.filter((g) => !pb.datasets.some((d) => d.url === g.url))];
  return { strength, why, target: T[kind].target, steps: T[kind].steps, kpi: T[kind].kpi, caveats, dataGrade: 'A', scale, payroll, subsectors: pb.subsectors, compare: pb.compare, datasets, more };
}

export type StatusLevel = 'critical' | 'watch' | 'stable' | 'nodata';

/**
 * Georgia's measured position in one sector. `level` is decided only by the growth metric's value and Georgia's rank in it, so a
 * "critical" badge always has a published number behind it; it is a description of the latest release, not a forecast.
 */
export interface SectorStatus {
  sector: string;
  label: string;
  pillar: Pillar;
  level: StatusLevel;
  /** Fixed wording the badge shows for each level. */
  status: string;
  /** Growth metric the level is based on. */
  metric?: MetricKey;
  metricLabel?: string;
  source?: MetricDef['source'];
  value: number | null;
  rank?: number;
  compared?: number;
  statesAhead?: number;
  /** Georgia private jobs in the sector (QCEW), when published. */
  jobs?: number | null;
  /** Fastest-growing state on the same metric. */
  leader?: string;
  leaderValue?: number;
  why: string;
}

export const STATUS_LABEL: Record<StatusLevel, string> = {
  critical: 'Critical vulnerability active',
  watch: 'Watch',
  stable: 'Stable',
  nodata: 'Not published',
};

/** Growth metric used for each sector's status: the sector's own QCEW 1-yr change, its aliased base metric, or CES where there is no QCEW series. */
const statusMetric = (s: Sector): MetricKey | undefined =>
  s.aliases?.yoy ?? (s.qcew ? (`${s.id}:yoy` as MetricKey) : s.ces ? (s.aliases?.ces12m ?? (`${s.id}:ces12m` as MetricKey)) : undefined);

/**
 * Status per sector plus the whole economy, from the newest release in `rows`. Thresholds, applied to Georgia's own value and rank:
 * critical = jobs fell over the year and Georgia is in the bottom quarter of states; watch = jobs fell, or Georgia is in the bottom
 * half; stable = neither; nodata = BLS has not published the value for Georgia.
 */
export function sectorStatuses(rows: StateRow[]): SectorStatus[] {
  const ga = rows.find((r) => r.code === 'GA');
  const entries: { sector: string; label: string; pillar: Pillar; key?: MetricKey }[] = [
    { sector: 'total', label: 'Whole economy (total nonfarm)', pillar: 'workforce', key: 'nonfarm12m' },
    ...SECTORS.map((s) => ({ sector: s.id, label: s.label, pillar: `sector-${s.id}` as Pillar, key: statusMetric(s) })),
  ];
  return entries.map(({ sector, label, pillar, key }) => {
    const def = key ? METRICS.find((m) => m.key === key) : undefined;
    const v = key && ga ? ga.metrics[key] : undefined;
    const base: SectorStatus = { sector, label, pillar, level: 'nodata', status: STATUS_LABEL.nodata, metric: key, metricLabel: def?.label, source: def?.source, value: null, jobs: ga?.context?.[sector]?.jobs ?? null, why: '' };
    if (!key || !def || typeof v !== 'number') return { ...base, why: `BLS has not published ${def?.label ?? 'a 1-year job change'} for Georgia in the latest release; no status is inferred and the value is never treated as zero.` };
    const have = rows.filter((r) => typeof r.metrics[key] === 'number');
    const compared = have.length;
    const rank = ga?.ranks[key];
    const bottomQuarter = rank !== undefined && rank > Math.floor(compared * 0.75);
    const bottomHalf = rank !== undefined && rank > compared / 2;
    const level: StatusLevel = v < 0 && bottomQuarter ? 'critical' : v < 0 || bottomHalf ? 'watch' : 'stable';
    const best = have.reduce((a, b) => (b.metrics[key]! > a.metrics[key]! ? b : a));
    const jobsTxt = typeof base.jobs === 'number' ? ` Georgia's ${base.jobs.toLocaleString('en-US')} private jobs in this sector are what competitor recruiting targets.` : '';
    const why = `${def.label}: Georgia ${v > 0 ? '+' : ''}${v}${def.unit === '%' ? '%' : ''}, rank ${rank ?? 'n/a'} of ${compared} (BLS ${def.source}). ${compared - (rank ?? compared)} states behind, ${(rank ?? 1) - 1} ahead; fastest is ${best.name} at ${best.metrics[key]}${def.unit === '%' ? '%' : ''}.${jobsTxt}`;
    return { ...base, level, status: STATUS_LABEL[level], value: v, rank, compared, statesAhead: (rank ?? 1) - 1, leader: best.name, leaderValue: best.metrics[key]!, why };
  });
}
