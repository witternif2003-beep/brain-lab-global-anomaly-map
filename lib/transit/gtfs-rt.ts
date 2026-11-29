import martaRoutes from './marta-routes.json';

/** Minimal GTFS-realtime VehiclePosition decoder (gtfs.org/documentation/realtime/proto, field numbers from gtfs-realtime.proto). */
export interface TransitVehicle { id: string; label: string; routeId: string; route: string; routeType: number | null; lat: number; lon: number; bearing: number | null; speedMs: number | null; timestamp: number | null }
export interface FeedMessage { timestamp: number | null; vehicles: TransitVehicle[] }

class Reader {
  pos = 0;
  constructor(private b: Uint8Array) {}
  varint(): number {
    let r = 0, s = 1, x: number;
    do { x = this.b[this.pos++]; r += (x & 0x7f) * s; s *= 128; } while (x & 0x80);
    return r;
  }
  float(): number { const v = new DataView(this.b.buffer, this.b.byteOffset + this.pos, 4).getFloat32(0, true); this.pos += 4; return v; }
  string(n: number): string { const s = new TextDecoder().decode(this.b.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const n = this.varint(); this.pos += n; }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`GTFS-rt: unsupported wire type ${wire}`);
  }
  fields(end: number, fn: (tag: number, wire: number) => void): void {
    while (this.pos < end) { const k = this.varint(); fn(Math.floor(k / 8), k & 7); }
    if (this.pos !== end) throw new Error('GTFS-rt: truncated message');
  }
}

type Raw = { id?: string; label?: string; vid?: string; routeId?: string; lat?: number; lon?: number; bearing?: number; speed?: number; ts?: number };

export function decodeVehiclePositions(buf: Uint8Array, routes: Record<string, [string, number]> = martaRoutes as unknown as Record<string, [string, number]>): FeedMessage {
  const r = new Reader(buf);
  let timestamp: number | null = null;
  const out: TransitVehicle[] = [];
  const sub = (fn: (tag: number, wire: number) => void) => { const n = r.varint(); r.fields(r.pos + n, fn); };
  r.fields(buf.length, (tag, wire) => {
    if (tag === 1 && wire === 2) sub((t, w) => (t === 3 && w === 0 ? (timestamp = r.varint()) : r.skip(w)));
    else if (tag === 2 && wire === 2) {
      const v: Raw = {};
      sub((t, w) => {
        if (t === 1 && w === 2) v.id = r.string(r.varint());
        else if (t === 4 && w === 2) sub((t2, w2) => {
          if (t2 === 1 && w2 === 2) sub((t3, w3) => (t3 === 5 && w3 === 2 ? (v.routeId = r.string(r.varint())) : r.skip(w3)));
          else if (t2 === 2 && w2 === 2) sub((t3, w3) => (w3 !== 5 ? r.skip(w3) : t3 === 1 ? (v.lat = r.float()) : t3 === 2 ? (v.lon = r.float()) : t3 === 3 ? (v.bearing = r.float()) : t3 === 5 ? (v.speed = r.float()) : r.skip(w3)));
          else if (t2 === 5 && w2 === 0) v.ts = r.varint();
          else if (t2 === 8 && w2 === 2) sub((t3, w3) => (t3 === 1 && w3 === 2 ? (v.vid = r.string(r.varint())) : t3 === 2 && w3 === 2 ? (v.label = r.string(r.varint())) : r.skip(w3)));
          else r.skip(w2);
        });
        else r.skip(w);
      });
      if (v.lat === undefined || v.lon === undefined || !v.routeId) return;
      const rt = routes[v.routeId];
      out.push({ id: v.vid ?? v.id ?? '', label: v.label ?? v.vid ?? v.id ?? '', routeId: v.routeId, route: rt?.[0] ?? v.routeId, routeType: rt?.[1] ?? null, lat: v.lat, lon: v.lon, bearing: v.bearing ?? null, speedMs: v.speed ?? null, timestamp: v.ts ?? null });
    } else r.skip(wire);
  });
  return { timestamp, vehicles: out };
}

/** On-map label for a public-transit vehicle; route names come only from the agency's GTFS routes.txt. */
export function transitLabel(v: Pick<TransitVehicle, 'route' | 'routeType'>): string {
  return `MARTA ${v.routeType === 3 || v.routeType === null ? 'bus' : 'train'} ${v.route}`;
}
