/** Minimal WKT reader for the primitives the GSIP profile encodes, plus decomposition of aggregates. */
import type { GmPrimitive, GeometryInfoGroup } from './types';

export type WktKind = 'POINT' | 'LINESTRING' | 'POLYGON' | 'MULTIPOINT' | 'MULTILINESTRING' | 'MULTIPOLYGON' | 'GEOMETRYCOLLECTION';
const AGGREGATES: WktKind[] = ['MULTIPOINT', 'MULTILINESTRING', 'MULTIPOLYGON', 'GEOMETRYCOLLECTION'];

export interface ParsedWkt { kind: WktKind; body: string }

export function parseWkt(wkt: string): ParsedWkt {
  const m = /^\s*([A-Z]+)\s*(Z|M|ZM)?\s*\((.*)\)\s*$/is.exec(wkt);
  if (!m) throw new Error(`WKT not parseable: ${wkt.slice(0, 48)}`);
  const kind = m[1].toUpperCase() as WktKind;
  if (!['POINT', 'LINESTRING', 'POLYGON', ...AGGREGATES].includes(kind)) throw new Error(`Unsupported WKT type ${kind}`);
  return { kind, body: m[3] };
}

export const isAggregate = (k: WktKind) => AGGREGATES.includes(k);

const nums = (s: string) => s.trim().split(/\s+/).map(Number);
const coordList = (s: string) => s.split(',').map((c) => nums(c.replace(/[()]/g, '')));

/** Splits one level of parentheses, so MULTIPOLYGON bodies stay intact. */
function splitTop(body: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(body.slice(start, i)); start = i + 1; }
  }
  out.push(body.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Every aggregate becomes one or more single WKT primitives; a single primitive is returned unchanged. */
export function decompose(wkt: string): string[] {
  const { kind, body } = parseWkt(wkt);
  switch (kind) {
    case 'MULTIPOINT':
      return splitTop(body).map((p) => `POINT(${p.replace(/[()]/g, '').trim()})`);
    case 'MULTILINESTRING':
      return splitTop(body).map((p) => `LINESTRING(${p.replace(/^\(|\)$/g, '')})`);
    case 'MULTIPOLYGON':
      return splitTop(body).map((p) => `POLYGON(${p.replace(/^\(|\)$/g, '')})`);
    case 'GEOMETRYCOLLECTION':
      return splitTop(body).flatMap((p) => decompose(p));
    default:
      return [wkt];
  }
}

export function encodePrimitive(wkt: string, info: GeometryInfoGroup): GmPrimitive {
  const { kind, body } = parseWkt(wkt);
  if (isAggregate(kind)) throw new Error(`Aggregate ${kind} must be decomposed before encoding`);
  if (kind === 'POINT') return { kind: 'GM_Point', coordinates: nums(body), geometryInfo: info };
  if (kind === 'LINESTRING') return { kind: 'GM_Curve', coordinates: coordList(body), geometryInfo: info };
  return { kind: 'GM_Surface', coordinates: coordList(body.replace(/^\(|\)$/g, '')), geometryInfo: info };
}

/** Inverse of encodePrimitive, for the publish -> parse -> re-encode round-trip gate. */
export function primitiveToWkt(g: GmPrimitive): string {
  const pt = (c: readonly number[]) => c.join(' ');
  if (g.kind === 'GM_Point') return `POINT(${pt(g.coordinates as readonly number[])})`;
  const ring = (g.coordinates as readonly (readonly number[])[]).map(pt).join(',');
  return g.kind === 'GM_Curve' ? `LINESTRING(${ring})` : `POLYGON((${ring}))`;
}
