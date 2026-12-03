import type { CanonicalCrash, CanonicalRoadSegment, GateOutcome, KABCO, Quarantined, QuarantineCode, TrafficControlDevice } from './types';

/** A rule set the gates depend on; `available` false (codebook not loaded, service down) quarantines every record. */
export interface Validator<T> { name: string; available(): boolean; check(x: T): string | null }

const fail = <T>(record: T, code: QuarantineCode, detail: string): Quarantined<T> => ({ record, code, detail });

/** Gate A: mandatory HPMS inventory items present and well-formed. */
export function gateA(s: CanonicalRoadSegment): string | null {
  const missing: string[] = [];
  if (!/^\d{2}$/.test(s.stateCode)) missing.push('stateCode');
  if (!s.routeId) missing.push('routeId');
  for (const k of ['beginPoint', 'endPoint', 'functionalClass', 'throughLanes', 'surfaceType', 'structureType'] as const) if (!Number.isFinite(s[k])) missing.push(k);
  if (Number.isFinite(s.functionalClass) && (s.functionalClass < 1 || s.functionalClass > 7)) missing.push('functionalClass(1-7)');
  if (Number.isFinite(s.throughLanes) && s.throughLanes <= 0) missing.push('throughLanes(>0)');
  return missing.length ? missing.join(',') : null;
}

/** Gate B: positive LRS direction. */
export const gateB = (s: CanonicalRoadSegment): string | null => (s.endPoint > s.beginPoint ? null : `endPoint ${s.endPoint} <= beginPoint ${s.beginPoint}`);

/** Roads are LINESTRING only; every other WKT type is UNSUPPORTED_GEOMETRY. */
export function gateGeometry(s: CanonicalRoadSegment): string | null {
  const m = /^\s*([A-Z]+)\s*\((.*)\)\s*$/s.exec(s.geometryWkt);
  if (!m) return 'unparseable WKT';
  if (m[1] !== 'LINESTRING') return `${m[1]} is not LINESTRING`;
  const pts = m[2].split(',').map((p) => p.trim().split(/\s+/).map(Number));
  if (pts.length < 2 || pts.some((p) => p.length < 2 || p.some((v) => !Number.isFinite(v)))) return 'LINESTRING needs >= 2 numeric points';
  return null;
}

/**
 * MUTCD vehicular signal face rules, from the 2009 MUTCD Part 4D text (mutcd.fhwa.dot.gov/htm/2009/part4/part4d.htm,
 * retrieved 2026-12-03): a face has three, four or five sections, except a single section continuously showing a GREEN
 * ARROW; lenses are 8 or 12 in nominal. That these paragraphs are unchanged in the 11th Edition Revision 1 is UNVERIFIED.
 */
export const mutcdSignalFaceRules: Validator<TrafficControlDevice> = {
  name: 'MUTCD Part 4D signal face (2009 text)',
  available: () => true,
  check(d) {
    const singleOk = d.sections === 1 && d.continuousGreenArrowOnly === true;
    if (!singleOk && (d.sections < 3 || d.sections > 5)) return `${d.deviceId}: ${d.sections} signal sections (shall be 3, 4 or 5)`;
    if (d.lensInches.length !== d.sections) return `${d.deviceId}: ${d.lensInches.length} lens sizes for ${d.sections} sections`;
    const bad = d.lensInches.find((l) => l !== 8 && l !== 12);
    return bad === undefined ? null : `${d.deviceId}: ${bad} in lens (shall be 8 or 12 in)`;
  },
};

const KABCO_SET = new Set<KABCO>(['K', 'A', 'B', 'C', 'O']);
/** KABCO injury severity as used by FARS/CRSS and MMUCC; anything else is quarantined. */
export const kabcoRules: Validator<CanonicalCrash> = {
  name: 'KABCO severity',
  available: () => true,
  check: (c) => (KABCO_SET.has(c.severityKABCO) ? null : `severity ${String(c.severityKABCO)} not in K/A/B/C/O`),
};

/** MMUCC crash elements required by the pipeline spec. Element titles behind these ids were not re-checked (NHTSA page 403). */
export const MMUCC_REQUIRED = ['C2', 'C4', 'C7'] as const;
export const mmuccRules: Validator<CanonicalCrash> = {
  name: 'MMUCC core elements',
  available: () => true,
  check(c) {
    const miss = MMUCC_REQUIRED.filter((k) => c.mmuccElements[k] === undefined || c.mmuccElements[k] === '');
    return miss.length ? `missing ${miss.join(',')}` : null;
  },
};

/** Gates A, B, geometry and MUTCD for road segments. Fail-closed: an unavailable validator quarantines 100%. */
export function validateSegments(segs: CanonicalRoadSegment[], mutcd: Validator<TrafficControlDevice> = mutcdSignalFaceRules): GateOutcome<CanonicalRoadSegment> {
  if (!mutcd.available()) return { accepted: [], quarantined: segs.map((s) => fail(s, 'VALIDATOR_UNAVAILABLE', `${mutcd.name} unavailable`)) };
  const out: GateOutcome<CanonicalRoadSegment> = { accepted: [], quarantined: [] };
  for (const s of segs) {
    let e: string | null;
    if ((e = gateA(s))) out.quarantined.push(fail(s, 'HPMS_MISSING_FIELD', e));
    else if ((e = gateB(s))) out.quarantined.push(fail(s, 'LRS_DIRECTION', e));
    else if ((e = gateGeometry(s))) out.quarantined.push(fail(s, 'UNSUPPORTED_GEOMETRY', e));
    else if ((e = (s.devices ?? []).map((d) => mutcd.check(d)).find((x) => x) ?? null)) out.quarantined.push(fail(s, 'MUTCD_DEVICE', e));
    else out.accepted.push(s);
  }
  return out;
}

/** KABCO and MMUCC gates for crashes, plus a finite WGS84 location. Fail-closed like validateSegments. */
export function validateCrashes(crashes: CanonicalCrash[], kabco: Validator<CanonicalCrash> = kabcoRules, mmucc: Validator<CanonicalCrash> = mmuccRules): GateOutcome<CanonicalCrash> {
  const down = [kabco, mmucc].find((v) => !v.available());
  if (down) return { accepted: [], quarantined: crashes.map((c) => fail(c, 'VALIDATOR_UNAVAILABLE', `${down.name} unavailable`)) };
  const out: GateOutcome<CanonicalCrash> = { accepted: [], quarantined: [] };
  for (const c of crashes) {
    let e: string | null;
    if ((e = kabco.check(c))) out.quarantined.push(fail(c, 'KABCO_INVALID', e));
    else if ((e = mmucc.check(c))) out.quarantined.push(fail(c, 'MMUCC_MISSING', e));
    else if (!(Math.abs(c.latitude) <= 90 && Math.abs(c.longitude) <= 180)) out.quarantined.push(fail(c, 'CRASH_LOCATION', `${c.latitude},${c.longitude}`));
    else out.accepted.push(c);
  }
  return out;
}
