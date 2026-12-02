import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMPARED, cesId, lausId, opportunities, parseBlsFlat, parseQcewStates, pctChange, qcewCandidates, scoreStates } from '../../lib/state-competitors';

test('state competitors: 50 states + DC + Puerto Rico, FIPS mapped', () => {
  assert.equal(COMPARED.length, 52);
  const by = Object.fromEntries(COMPARED.map((s) => [s.code, s.fips]));
  assert.equal(by.GA, '13'); assert.equal(by.DC, '11'); assert.equal(by.PR, '72'); assert.equal(by.WY, '56');
  assert.equal(new Set(COMPARED.map((s) => s.fips)).size, 52);
});

test('state competitors: BLS series ids match the published flat-file ids', () => {
  assert.equal(lausId('13', '03'), 'LASST130000000000003');
  assert.equal(lausId('13', '08'), 'LASST130000000000008');
  assert.equal(cesId('13', '00000000'), 'SMS13000000000000001');
  assert.equal(cesId('13', '43000000'), 'SMS13000004300000001');
});

const FLAT = [
  'series_id\tyear\tperiod\tvalue\tfootnote_codes',
  'SMS13000000000000001\t2025\tM10\t5000.0\t',
  'SMS13000000000000001\t2025\tM13\t9999.0\t',
  'SMS13000000000000001\t2026\tM09\t5040.0\t',
  'SMS13000000000000001\t2026\tM10\t5050.0\tP',
  'SMS01000000000000001\t2026\tM10\t-\t',
  'SMS99000000000000001\t2026\tM10\t1.0\t',
].join('\n');

test('state competitors: flat file keeps latest month, prior year and preliminary flag; skips M13 and non-numeric', () => {
  const m = parseBlsFlat(FLAT, new Set(['SMS13000000000000001', 'SMS01000000000000001']));
  assert.deepEqual(m.get('SMS13000000000000001'), { period: '2026-10', value: 5050, prior: 5000, preliminary: true });
  assert.equal(m.has('SMS01000000000000001'), false);
  assert.equal(m.has('SMS99000000000000001'), false);
  assert.equal(pctChange(m.get('SMS13000000000000001')), 1);
  assert.equal(pctChange(undefined), null);
  assert.equal(pctChange({ period: '2026-10', value: 1, prior: null, preliminary: false }), null);
});

const QH = '"area_fips","own_code","industry_code","disclosure_code","month3_emplvl","avg_wkly_wage","lq_month3_emplvl","oty_month3_emplvl_pct_chg"';
test('state competitors: QCEW picks private state rows; suppressed rows are null, not zero', () => {
  const csv = [QH, '"13000","1","48-49","","18680","1309","0.97","1.0"', '"13000","5","48-49","","277985","1338","1.26","-1.3"', '"13121","5","48-49","","1","1","1","1"', '"02000","5","48-49","N","0","0","",""', '"01000","5","48-49","","","900","",""'].join('\n');
  const m = parseQcewStates(csv);
  assert.deepEqual(m.get('13'), { employment: 277985, empYoYPct: -1.3, lq: 1.26, avgWeeklyWage: 1338 });
  assert.deepEqual(m.get('02'), { employment: null, empYoYPct: null, lq: null, avgWeeklyWage: null });
  assert.equal(m.get('01')!.lq, null);
  assert.equal(m.size, 3);
});

test('state competitors: QCEW candidates walk back from the previous quarter', () => {
  assert.deepEqual(qcewCandidates(new Date('2026-12-01T00:00:00Z'), 3), [{ year: 2026, qtr: 3 }, { year: 2026, qtr: 2 }, { year: 2026, qtr: 1 }]);
  assert.deepEqual(qcewCandidates(new Date('2026-02-01T00:00:00Z'), 2), [{ year: 2025, qtr: 4 }, { year: 2025, qtr: 3 }]);
});

const row = (code: string, metrics: Record<string, number | null>) => ({ code, name: code, fips: '00', metrics });
test('state competitors: ranks tie, lower unemployment wins, missing values never count', () => {
  const s = scoreStates([
    row('GA', { unempRate: 3.5, mfg12m: 0.5, hcLq: 1 }),
    row('TN', { unempRate: 3.0, mfg12m: 0.5, hcLq: 2 }),
    row('SC', { unempRate: 3.0, mfg12m: null }),
    row('AL', { unempRate: 4.0, mfg12m: 1.2 }),
  ]);
  const by = Object.fromEntries(s.map((r) => [r.code, r]));
  assert.equal(by.TN.ranks.unempRate, 1); assert.equal(by.SC.ranks.unempRate, 1); assert.equal(by.GA.ranks.unempRate, 3);
  assert.equal(by.GA.ranks.mfg12m, 2); assert.equal(by.TN.ranks.mfg12m, 2);
  assert.deepEqual(by.SC.aheadOfGeorgia.workforce, { ahead: 1, compared: 1 });
  assert.deepEqual(by.SC.aheadOfGeorgia.industrial, { ahead: 0, compared: 0 });
  assert.deepEqual(by.AL.aheadOfGeorgia.industrial, { ahead: 1, compared: 1 });
  assert.deepEqual(by.TN.aheadOfGeorgia.industrial, { ahead: 0, compared: 1 });

  const o = opportunities(s, { LAUS: '2026-10', CES: '2026-10', QCEW: '2025 Q4' });
  assert.deepEqual(o.map((x) => `${x.state}:${x.metric}:${x.gap}`).sort(), ['AL:mfg12m:0.7', 'SC:unempRate:0.5', 'TN:unempRate:0.5']);
  assert.ok(o.every((x) => x.action.length > 0 && x.period));
  assert.equal(o.some((x) => x.metric === 'hcLq'), false);
  assert.deepEqual(opportunities(s.filter((r) => r.code !== 'GA'), { LAUS: '', CES: '', QCEW: '' }), []);
});

test('state competitors: the original 3-pillar tab is kept and the live board is added', () => {
  const page = readFileSync(new URL('../../app/three-pillars/page.tsx', import.meta.url), 'utf8');
  for (const kept of ['GEORGIA 3-PILLAR ECONOMIC ARCHITECTURE & COMPETITOR EXPLOITATION MATRIX', '3 PILLARS • 7 ALLY STATES', 'EXECUTIVE_PILLAR_STRATEGIES', 'EXPLOITATION ANALYSIS']) assert.ok(page.includes(kept), kept);
  assert.ok(page.includes('<StateCompetitorBoard />'));
});

import { METRICS, PILLARS, SECTORS, pillarsOf } from '../../lib/state-competitors';

test('state competitors: every NAICS sector is its own pillar and the original 3 come first', () => {
  assert.deepEqual(PILLARS.slice(0, 3).map((p) => p.id), ['logistics', 'industrial', 'workforce']);
  assert.equal(PILLARS.length, 3 + SECTORS.length);
  assert.equal(SECTORS.length, 20);
  assert.equal(new Set(METRICS.map((m) => m.key)).size, METRICS.length);
  for (const p of PILLARS) assert.ok(METRICS.some((m) => pillarsOf(m).includes(p.id)), `no metric for ${p.id}`);
  assert.ok(METRICS.every((m) => m.higherIsBetter === null || (m.action ?? '').length > 0 || !m.key.includes(':')));
  assert.deepEqual(pillarsOf(METRICS.find((m) => m.key === 'mfgLq')!), ['industrial', 'sector-manufacturing']);
});

test('state competitors: a metric shared by two pillars counts once in the whole-economy tally', () => {
  const s = scoreStates([row('GA', { mfgLq: 1, 'construction:yoy': 1 }), row('AL', { mfgLq: 2, 'construction:yoy': 0 })]);
  const al = s.find((r) => r.code === 'AL')!;
  assert.deepEqual(al.aheadOfGeorgia.industrial, { ahead: 1, compared: 1 });
  assert.deepEqual(al.aheadOfGeorgia['sector-manufacturing'], { ahead: 1, compared: 1 });
  assert.deepEqual(al.aheadOfGeorgia['sector-construction'], { ahead: 0, compared: 1 });
  assert.deepEqual(al.aheadAll, { ahead: 1, compared: 2 });
});

import { briefFor, type Opportunity } from '../../lib/state-competitors';

const opp = (o: Partial<Opportunity>): Opportunity => ({ state: 'TX', name: 'Texas', pillar: 'sector-construction', metric: 'construction:yoy', label: 'Construction jobs, 1-yr change (QCEW)', unit: '%', value: 4.2, georgia: 0.6, gap: 3.6, period: '2026 Q1', source: 'QCEW', action: '', stateRank: 3, georgiaRank: 40, compared: 52, ...o });

test('briefFor builds a strong, sourced brief with 3 steps from the measured gap', () => {
  const b = briefFor(opp({}));
  assert.equal(b.strength, 'Strong');
  assert.equal(b.steps.length, 3);
  assert.match(b.why, /Texas 4\.2 vs Georgia 0\.6/);
  assert.match(b.why, /ranks 3 of 52; Georgia ranks 40 of 52/);
  assert.match(b.why, /BLS QCEW, 2026 Q1/);
  assert.match(b.target, /construction/);
  assert.ok(b.caveats.some((c) => /unverified/.test(c)));
});

test('briefFor flags narrow gaps as possibly within sampling error', () => {
  const b = briefFor(opp({ gap: 0.2, value: 0.8 }));
  assert.equal(b.strength, 'Narrow');
  assert.ok(b.caveats.some((c) => /sampling error/.test(c)));
});

test('briefFor picks LQ, unemployment and CES templates and caveats', () => {
  assert.match(briefFor(opp({ metric: 'mfgLq', unit: 'x', value: 1.8, georgia: 1.07, gap: 0.73 })).steps[0], /LQ: 1\.8x/);
  const u = briefFor(opp({ metric: 'unempRate', source: 'LAUS', value: 2.1, georgia: 3.3, gap: 1.2 }));
  assert.ok(u.caveats.some((c) => /tighter/.test(c)));
  const c = briefFor(opp({ metric: 'finance:ces12m', source: 'CES', period: '2026-10' }));
  assert.match(c.target, /financial activities/);
  assert.ok(c.caveats.some((x) => /preliminary/.test(x)));
});

test('opportunities carry state rank, Georgia rank and comparison count', () => {
  const rows = scoreStates([
    { code: 'GA', name: 'Georgia', fips: '13', metrics: { unempRate: 3.3 } },
    { code: 'TX', name: 'Texas', fips: '48', metrics: { unempRate: 2.0 } },
    { code: 'OH', name: 'Ohio', fips: '39', metrics: { unempRate: 4.0 } },
  ]);
  const o = opportunities(rows, { LAUS: '2026-10', CES: '', QCEW: '' }).find((x) => x.metric === 'unempRate')!;
  assert.deepEqual([o.stateRank, o.georgiaRank, o.compared], [1, 2, 3]);
});

import { PLAYBOOKS } from '../../lib/sector-playbooks';
import { SECTORS as ALL_SECTORS, sectorOfMetric } from '../../lib/state-competitors';

test('every sector and the all-industry view has a playbook with subsectors and https datasets', () => {
  for (const id of ['total', ...ALL_SECTORS.map((s) => s.id)]) {
    const pb = PLAYBOOKS[id];
    assert.ok(pb, id);
    assert.ok(pb.subsectors.length > 0 && pb.compare.length > 0 && pb.datasets.length > 0, id);
    for (const d of pb.datasets) assert.match(d.url, /^https:\/\//);
  }
  assert.equal(sectorOfMetric('mfgLq'), 'manufacturing');
  assert.equal(sectorOfMetric('food:yoy'), 'food');
  assert.equal(sectorOfMetric('unempRate'), 'total');
});

test('opportunities carry sector job counts and wages; briefs derive the payroll gap', () => {
  const rows = scoreStates([
    { code: 'GA', name: 'Georgia', fips: '13', metrics: { 'construction:yoy': 0.6 }, context: { construction: { jobs: 220000, wage: 1400 } } },
    { code: 'TX', name: 'Texas', fips: '48', metrics: { 'construction:yoy': 4.2 }, context: { construction: { jobs: 900000, wage: 1300 } } },
  ]);
  const o = opportunities(rows, { LAUS: '', CES: '', QCEW: '2026 Q1' })[0];
  assert.deepEqual([o.sector, o.stateJobs, o.georgiaJobs, o.stateWage, o.georgiaWage], ['construction', 900000, 220000, 1300, 1400]);
  const b = briefFor(o);
  assert.match(b.scale!, /Texas 900,000 vs Georgia 220,000/);
  assert.match(b.payroll!, /\$5,200 less per worker per year/);
  assert.match(b.payroll!, /\$520,000 a year for a 100-job site/);
  assert.equal(b.more.length, 2);
  assert.match(b.more[0], /236 Construction of buildings/);
  assert.ok(b.datasets.some((d) => /bps/.test(d.url)));
  assert.ok(b.caveats.some((c) => /job mix/.test(c)));
});

test('briefs without published job or wage data omit scale and payroll instead of showing zero', () => {
  const b = briefFor(opp({ stateJobs: null, georgiaJobs: 5, stateWage: null, georgiaWage: 900 }));
  assert.equal(b.scale, undefined);
  assert.equal(b.payroll, undefined);
});

import { sectorStatuses, STATUS_LABEL } from '../../lib/state-competitors';

const srow = (code: string, name: string, metrics: Record<string, number>, context = {}) => ({ code, name, fips: '00', metrics, context });

test('sector status covers every sector plus the whole economy and applies the published thresholds', () => {
  const others = Array.from({ length: 11 }, (_, i) => srow(`S${i}`, `State ${i}`, { 'construction:yoy': 5 + i, 'retail:yoy': -9 + i, 'food:yoy': -4 + i }));
  const rows = scoreStates([
    srow('GA', 'Georgia', { 'construction:yoy': -2.5, 'retail:yoy': -1, 'food:yoy': 3.5 }, { construction: { jobs: 236703, wage: 1672 } }),
    ...others,
  ]);
  const st = sectorStatuses(rows);
  assert.equal(st.length, 21);
  assert.equal(st[0].sector, 'total');
  const by = Object.fromEntries(st.map((s) => [s.sector, s]));
  assert.equal(by.construction.level, 'critical');
  assert.equal(by.construction.status, STATUS_LABEL.critical);
  assert.match(by.construction.why, /rank 12 of 12/);
  assert.match(by.construction.why, /236,703 private jobs/);
  assert.equal(by.retail.level, 'watch');
  assert.equal(by.food.level, 'stable');
  assert.equal(by.total.level, 'nodata');
  assert.equal(by.total.value, null);
  assert.match(by.total.why, /never treated as zero/);
  assert.equal(by.mining.level, 'nodata');
});

test('a sector whose jobs fell but which still ranks mid-table is watch, not critical', () => {
  const rows = scoreStates([
    srow('GA', 'Georgia', { 'utilities:yoy': -1 }),
    ...Array.from({ length: 9 }, (_, i) => srow(`S${i}`, `State ${i}`, { 'utilities:yoy': i < 4 ? 3 : -5 })),
  ]);
  const u = sectorStatuses(rows).find((s) => s.sector === 'utilities')!;
  assert.equal(u.level, 'watch');
  assert.equal(u.rank, 5);
});
