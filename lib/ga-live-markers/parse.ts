import { mslFromGeometricFt } from "./geoid";
export const GA_BBOX = { west: -85.7, south: 30.3, east: -80.8, north: 35.1 };

export type OsmInfraKind = "signals" | "towers" | "police" | "firestations" | "sirens" | "speedcams" | "alpr";
export type LiveLayer = "aircraft" | "transit" | "micromobility" | "stations" | "streamgauges" | "quakes" | "tfr" | "augusta911" | "athens911" | "gdotcams" | "ga511events" | "pireps" | "equipment" | "policereports" | "policetech" | "webcams" | "vessels" | "celltowers" | "opencellid" | OsmInfraKind;
export type LiveValue = string | number | boolean | null;

export interface LiveMarker {
  lon: number;
  lat: number;
  observedAt: string | null;
  label: string;
  props: Record<string, LiveValue>;
}

const round = (n: number, d = 5) => Math.round(n * 10 ** d) / 10 ** d;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const inBox = (lon: number, lat: number) => lon >= GA_BBOX.west && lon <= GA_BBOX.east && lat >= GA_BBOX.south && lat <= GA_BBOX.north;

function marker(lon: number | null, lat: number | null, observedAt: string | null, label: string, props: Record<string, LiveValue>): LiveMarker | null {
  if (lon === null || lat === null || !inBox(lon, lat)) return null;
  return { lon, lat, observedAt, label, props };
}

/** GNSS (ellipsoid) altitude in feet → feet above mean sea level via GEOID18. */
const mslFt = (geomFt: number | null, lat: number | null, lon: number | null) =>
  geomFt === null || lat === null || lon === null ? null : Math.round(mslFromGeometricFt(geomFt, lat, lon) / 0.3048);

const keep = (m: LiveMarker | null): m is LiveMarker => m !== null;

/** adsb.lol dbFlags bits for aircraft whose owners opted out of public display (FAA PIA and LADD programmes). */
const PRIVACY_FLAGS = 4 | 8;
const MAX_POSITION_AGE_S = 60;

interface AdsbAircraft {
  flight?: string; t?: string; lat?: number; lon?: number; alt_baro?: number | "ground"; alt_geom?: number; gs?: number; track?: number;
  baro_rate?: number; geom_rate?: number;
  seen_pos?: number; category?: string; emergency?: string; dbFlags?: number; type?: string; nac_p?: number;
}

/** Aircraft from an adsb.lol / readsb `v2` response; drops PIA/LADD aircraft and never returns ICAO hex or registration. */
export function parseAdsbLol(json: { ac?: AdsbAircraft[]; now?: number }, nowMs = Date.now()): LiveMarker[] {
  const now = json.now ?? nowMs;
  return (json.ac ?? [])
    .filter((a) => !((a.dbFlags ?? 0) & PRIVACY_FLAGS) && (a.seen_pos ?? 0) <= MAX_POSITION_AGE_S)
    .map((a) =>
      marker(num(a.lon), num(a.lat), new Date(now - (a.seen_pos ?? 0) * 1000).toISOString(), a.flight?.trim() || "no callsign", {
        type: a.t ?? null,
        altFt: a.alt_baro === "ground" ? 0 : num(a.alt_baro),
        altGeomFt: a.alt_baro === "ground" ? null : num(a.alt_geom),
        altMslFt: a.alt_baro === "ground" ? null : mslFt(num(a.alt_geom), num(a.lat), num(a.lon)),
        vRateFpm: a.alt_baro === "ground" ? null : num(a.baro_rate) ?? num(a.geom_rate),
        onGround: a.alt_baro === "ground",
        gsKt: num(a.gs),
        track: num(a.track),
        category: a.category ?? null,
        emergency: a.emergency && a.emergency !== "none" ? a.emergency : null,
        gpsNacp: a.type?.startsWith("adsb") ? num(a.nac_p) : null,
      }),
    )
    .filter(keep);
}

type AdsbPointResponse = { ac?: (AdsbAircraft & { hex?: string })[]; aircraft?: (AdsbAircraft & { hex?: string })[]; now?: number };

/** Merges adsb.lol (`ac`, `now` in ms) and adsb.fi (`aircraft`, `now` in s) point responses: freshest position per ICAO hex, privacy flags OR-ed across providers, hex dropped. */
export function mergeAdsbPoints(responses: AdsbPointResponse[], nowMs = Date.now()): { ac: AdsbAircraft[]; now: number } {
  const stamped = responses.map((r) => ({
    list: r.ac ?? r.aircraft ?? [],
    t: typeof r.now === "number" && Number.isFinite(r.now) ? (r.now < 1e11 ? r.now * 1000 : r.now) : nowMs,
  }));
  const now = stamped.length ? Math.max(...stamped.map((r) => r.t)) : nowMs;
  const byHex = new Map<string, AdsbAircraft>();
  const anon: AdsbAircraft[] = [];
  for (const { list, t } of stamped) {
    for (const { hex, ...a } of list) {
      const cur: AdsbAircraft = { ...a, seen_pos: (a.seen_pos ?? 0) + (now - t) / 1000 };
      if (!hex) {
        anon.push(cur);
        continue;
      }
      const prev = byHex.get(hex);
      const flags = (prev?.dbFlags ?? 0) | (cur.dbFlags ?? 0);
      const keep = !prev || (cur.seen_pos ?? 0) < (prev.seen_pos ?? 0) ? cur : prev;
      byHex.set(hex, { ...keep, dbFlags: flags });
    }
  }
  return { ac: [...byHex.values(), ...anon], now };
}

/** Aircraft from the OpenSky `/states/all` response (fallback source). */
export function parseOpenSky(json: { time?: number; states?: unknown[][] | null }): LiveMarker[] {
  return (json.states ?? [])
    .map((s) => {
      const t = num(s[3]) ?? json.time ?? null;
      const altM = num(s[7]);
      const geoM = num(s[13]);
      const v = num(s[9]);
      return marker(num(s[5]), num(s[6]), t === null ? null : new Date(t * 1000).toISOString(), String(s[1] ?? "").trim() || "no callsign", {
        type: null,
        altFt: altM === null ? null : Math.round(altM * 3.28084),
        altGeomFt: geoM === null ? null : Math.round(geoM * 3.28084),
        altMslFt: mslFt(geoM === null ? null : geoM * 3.28084, num(s[6]), num(s[5])),
        vRateFpm: num(s[11]) === null ? null : Math.round(num(s[11])! * 196.850394),
        onGround: s[8] === true,
        gsKt: v === null ? null : round(v * 1.943844, 1),
        track: num(s[10]),
        category: null,
        emergency: null,
        gpsNacp: null,
      });
    })
    .filter(keep);
}

class Pb {
  pos = 0;
  private view: DataView;
  constructor(private buf: Uint8Array, private end = buf.length) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  more() { return this.pos < this.end; }
  varint(): number {
    let r = 0;
    let shift = 0;
    for (;;) {
      if (this.pos >= this.end) throw new Error("truncated varint");
      const b = this.buf[this.pos++];
      r += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return r;
      shift += 7;
      if (shift > 63) throw new Error("varint too long");
    }
  }
  key(): { field: number; wire: number } {
    const k = this.varint();
    return { field: Math.floor(k / 8), wire: k % 8 };
  }
  sub(): Pb {
    const len = this.varint();
    if (this.pos + len > this.end) throw new Error("truncated message");
    const p = new Pb(this.buf, this.pos + len);
    p.pos = this.pos;
    this.pos += len;
    return p;
  }
  str(): string {
    const p = this.sub();
    return new TextDecoder().decode(this.buf.subarray(p.pos, p.end));
  }
  float(): number {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  skip(wire: number) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.sub();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`unsupported wire type ${wire}`);
  }
}

export interface GtfsVehicle {
  lat: number; lon: number; bearing: number | null; speedMs: number | null; timestamp: number | null;
  routeId: string | null; tripId: string | null; vehicleLabel: string | null;
}

function decodeVehicle(p: Pb): GtfsVehicle | null {
  const v: GtfsVehicle = { lat: NaN, lon: NaN, bearing: null, speedMs: null, timestamp: null, routeId: null, tripId: null, vehicleLabel: null };
  while (p.more()) {
    const { field, wire } = p.key();
    if (field === 1 && wire === 2) {
      const t = p.sub();
      while (t.more()) {
        const k = t.key();
        if (k.field === 1 && k.wire === 2) v.tripId = t.str();
        else if (k.field === 5 && k.wire === 2) v.routeId = t.str();
        else t.skip(k.wire);
      }
    } else if (field === 2 && wire === 2) {
      const q = p.sub();
      while (q.more()) {
        const k = q.key();
        if (k.field === 1 && k.wire === 5) v.lat = q.float();
        else if (k.field === 2 && k.wire === 5) v.lon = q.float();
        else if (k.field === 3 && k.wire === 5) v.bearing = q.float();
        else if (k.field === 5 && k.wire === 5) v.speedMs = q.float();
        else q.skip(k.wire);
      }
    } else if (field === 5 && wire === 0) v.timestamp = p.varint();
    else if (field === 8 && wire === 2) {
      const d = p.sub();
      while (d.more()) {
        const k = d.key();
        if (k.field === 2 && k.wire === 2) v.vehicleLabel = d.str();
        else d.skip(k.wire);
      }
    } else p.skip(wire);
  }
  return Number.isFinite(v.lat) && Number.isFinite(v.lon) ? v : null;
}

/** Vehicle positions from a GTFS-realtime FeedMessage (protobuf); only the fields the map needs are decoded. */
export function decodeGtfsRtVehicles(bytes: Uint8Array): { headerTimestamp: number | null; vehicles: GtfsVehicle[] } {
  const p = new Pb(bytes);
  let headerTimestamp: number | null = null;
  const vehicles: GtfsVehicle[] = [];
  while (p.more()) {
    const { field, wire } = p.key();
    if (field === 1 && wire === 2) {
      const h = p.sub();
      while (h.more()) {
        const k = h.key();
        if (k.field === 3 && k.wire === 0) headerTimestamp = h.varint();
        else h.skip(k.wire);
      }
    } else if (field === 2 && wire === 2) {
      const e = p.sub();
      while (e.more()) {
        const k = e.key();
        if (k.field === 4 && k.wire === 2) {
          const v = decodeVehicle(e.sub());
          if (v) vehicles.push(v);
        } else e.skip(k.wire);
      }
    } else p.skip(wire);
  }
  return { headerTimestamp, vehicles };
}

/** `routeNames` maps a feed route_id to the agency's public route_short_name (from its GTFS routes.txt); unmapped ids stay as-is. */
export function transitMarkers(vehicles: GtfsVehicle[], agency: string, routeNames: Record<string, string> = {}): LiveMarker[] {
  return vehicles
    .map((v) => {
      const route = v.routeId ? (routeNames[v.routeId] ?? v.routeId) : v.routeId;
      return marker(v.lon, v.lat, v.timestamp ? new Date(v.timestamp * 1000).toISOString() : null, route ? `Route ${route}` : `${agency} vehicle`, {
        agency,
        route,
        routeId: v.routeId,
        vehicle: v.vehicleLabel,
        bearing: v.bearing === null ? null : Math.round(v.bearing),
        speedMph: v.speedMs === null ? null : round(v.speedMs * 2.236936, 1),
      });
    })
    .filter(keep);
}

interface GbfsBike { lat?: number; lon?: number; is_reserved?: boolean | number; is_disabled?: boolean | number; vehicle_type?: string; current_range_meters?: number; last_reported?: number }

/** Parked shared scooters/bikes from a GBFS `free_bike_status` feed; reserved vehicles and vehicle IDs are dropped. */
export function parseGbfsFreeBikes(json: { last_updated?: number; data?: { bikes?: GbfsBike[] } }, operator: string): LiveMarker[] {
  return (json.data?.bikes ?? [])
    .filter((b) => !b.is_reserved)
    .map((b) => {
      const t = b.last_reported ?? json.last_updated ?? null;
      return marker(num(b.lon), num(b.lat), t ? new Date(t * 1000).toISOString() : null, operator, {
        operator,
        vehicleType: b.vehicle_type ?? null,
        disabled: !!b.is_disabled,
        rangeKm: num(b.current_range_meters) === null ? null : round(Number(b.current_range_meters) / 1000, 1),
      });
    })
    .filter(keep);
}

interface IemRow { station?: string; name?: string; network?: string; utc_valid?: string | null; lon?: number; lat?: number; tmpf?: number | null; dwpf?: number | null; relh?: number | null; sknt?: number | null; gust?: number | null; drct?: number | null; phour?: number | null; pday?: number | null }

/** Weather/hydrology stations from the Iowa Environmental Mesonet `currents` API; observations older than `maxAgeH` are dropped. */
export function parseIemCurrents(json: { data?: IemRow[] }, network: string, nowMs = Date.now(), maxAgeH = 6): LiveMarker[] {
  return (json.data ?? [])
    .filter((r) => r.utc_valid && nowMs - Date.parse(r.utc_valid) <= maxAgeH * 3_600_000)
    .map((r) =>
      marker(num(r.lon), num(r.lat), new Date(Date.parse(String(r.utc_valid))).toISOString(), r.name ?? r.station ?? "station", {
        station: r.station ?? null,
        network,
        tempF: num(r.tmpf),
        dewF: num(r.dwpf),
        rh: num(r.relh) === null ? null : Math.round(Number(r.relh)),
        windKt: num(r.sknt),
        gustKt: num(r.gust),
        windDir: num(r.drct),
        precipHourIn: num(r.phour),
        precipDayIn: num(r.pday),
      }),
    )
    .filter(keep);
}

interface UsgsSeries {
  sourceInfo?: { siteName?: string; siteCode?: { value?: string }[]; geoLocation?: { geogLocation?: { latitude?: number; longitude?: number } } };
  variable?: { variableCode?: { value?: string }[]; unit?: { unitCode?: string } };
  values?: { value?: { value?: string; dateTime?: string; qualifiers?: string[] }[] }[];
}

/** Latest gage height per site from a USGS NWIS instantaneous-values JSON response. */
export function parseUsgsIv(json: { value?: { timeSeries?: UsgsSeries[] } }): LiveMarker[] {
  const out = new Map<string, LiveMarker>();
  for (const s of json.value?.timeSeries ?? []) {
    const site = s.sourceInfo?.siteCode?.[0]?.value;
    const latest = s.values?.[0]?.value?.at(-1);
    const geo = s.sourceInfo?.geoLocation?.geogLocation;
    const v = num(latest?.value);
    if (!site || !latest?.dateTime || v === null || v <= -999_999) continue;
    const m = marker(num(geo?.longitude), num(geo?.latitude), new Date(latest.dateTime).toISOString(), s.sourceInfo?.siteName ?? site, {
      site,
      gageHeightFt: v,
      unit: s.variable?.unit?.unitCode ?? "ft",
      provisional: latest.qualifiers?.includes("P") ?? false,
    });
    if (m) out.set(site, m);
  }
  return [...out.values()];
}

interface UsgsOgcLatestFeature {
  geometry?: { coordinates?: unknown[] } | null;
  properties?: { monitoring_location_id?: string; time?: string; value?: string | null; unit_of_measure?: string; approval_status?: string } | null;
}

/** Latest gage height per site from the USGS Water Data OGC API `latest-continuous` collection; drops series older than maxAgeMs. */
export function parseUsgsOgcLatest(
  json: { features?: UsgsOgcLatestFeature[] },
  names: ReadonlyMap<string, string> = new Map(),
  now = Date.now(),
  maxAgeMs = 7 * 86_400_000,
): LiveMarker[] {
  const out = new Map<string, LiveMarker>();
  for (const f of json.features ?? []) {
    const p = f.properties ?? {};
    const id = p.monitoring_location_id;
    const v = num(p.value);
    const t = p.time ? Date.parse(p.time) : NaN;
    if (!id || v === null || v <= -999_999 || !Number.isFinite(t) || now - t > maxAgeMs) continue;
    const site = id.replace(/^USGS-/, "");
    const [lon, lat] = f.geometry?.coordinates ?? [];
    const m = marker(num(lon), num(lat), new Date(t).toISOString(), names.get(id) ?? `USGS ${site}`, {
      site,
      gageHeightFt: v,
      unit: p.unit_of_measure ?? "ft",
      provisional: p.approval_status === "Provisional",
    });
    if (m) out.set(site, m);
  }
  return [...out.values()];
}

interface UsgsQuakeFeature {
  geometry?: { coordinates?: unknown[] } | null;
  properties?: { mag?: number | null; place?: string | null; time?: number | null; type?: string | null; url?: string | null; status?: string | null };
}

/** Seismic events from a USGS FDSN event GeoJSON response (magnitude, depth, review status, event page). */
export function parseUsgsQuakes(json: { features?: UsgsQuakeFeature[] }): LiveMarker[] {
  return (json.features ?? [])
    .map((f) => {
      const [lon, lat, depth] = f.geometry?.coordinates ?? [];
      const p = f.properties ?? {};
      const mag = num(p.mag);
      const time = num(p.time);
      return marker(num(lon), num(lat), time === null ? null : new Date(time).toISOString(), `M${mag === null ? "?" : mag.toFixed(1)} ${p.place ?? ""}`.trim(), {
        mag: mag === null ? null : round(mag, 2),
        depthKm: num(depth) === null ? null : round(num(depth)!, 1),
        eventType: p.type ?? null,
        status: p.status ?? null,
        url: p.url ?? null,
      });
    })
    .filter(keep);
}

interface HifldCellTowerFeature {
  geometry?: { coordinates?: number[] } | null;
  properties?: { OBJECTID?: number; Licensee?: string; Callsign?: string; LocCity?: string; LocCounty?: string; StrucType?: string; AllStruc?: number; LicStatus?: string } | null;
}

/** HIFLD "Cellular Towers in the United States" (FCC cellular licence sites): fixed tower locations, not phones or users. */
export function parseHifldCellTowers(json: { features?: HifldCellTowerFeature[] }): LiveMarker[] {
  return (json.features ?? [])
    .map((f) => {
      const [lon, lat] = f.geometry?.coordinates ?? [];
      const p = f.properties ?? {};
      const text = (v: string | undefined) => v?.trim() || null;
      const height = num(p.AllStruc);
      const licensee = text(p.Licensee);
      const city = text(p.LocCity);
      return marker(num(lon), num(lat), null, [licensee, city].filter(Boolean).join(" · ") || "cell tower", {
        id: num(p.OBJECTID),
        licensee,
        callsign: text(p.Callsign),
        city,
        county: text(p.LocCounty),
        structure: text(p.StrucType),
        heightM: height === null || height <= 0 ? null : round(height, 1),
        licenceStatus: text(p.LicStatus),
      });
    })
    .filter(keep);
}

interface OsmElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

/** Which mapped public-safety infrastructure an OSM element is; untagged nodes are `out skel` traffic-signal nodes. */
export function osmInfraKind(tags: Record<string, string> | undefined): OsmInfraKind | null {
  if (!tags || tags.highway === "traffic_signals") return "signals";
  if (tags.amenity === "police") return "police";
  if (tags.amenity === "fire_station") return "firestations";
  if (tags.emergency === "siren") return "sirens";
  if (tags.highway === "speed_camera") return "speedcams";
  if (tags.man_made === "surveillance" && tags["surveillance:type"]?.toUpperCase() === "ALPR") return "alpr";
  if ((tags.man_made === "mast" || tags.man_made === "tower") && tags["tower:type"] === "communication") return "towers";
  return null;
}

const INFRA_LABEL: Record<OsmInfraKind, string> = {
  signals: "Traffic signal",
  towers: "Communication tower",
  police: "Police facility",
  firestations: "Fire station",
  sirens: "Outdoor warning siren",
  speedcams: "Speed camera",
  alpr: "Plate-reader camera (location)",
};

const tagOr = (t: Record<string, string>, ...keys: string[]) => keys.map((k) => t[k]).find((v) => v?.trim())?.trim() ?? null;
const commUses = (t: Record<string, string>) =>
  Object.entries(t)
    .filter(([k, v]) => k.startsWith("communication:") && v === "yes")
    .map(([k]) => k.slice("communication:".length).replace(/_/g, " "))
    .join(", ") || null;

/** OpenStreetMap public-safety infrastructure from an Overpass JSON response, split by kind; `observedAt` is the OSM database time. */
export function parseOverpassInfra(json: { osm3s?: { timestamp_osm_base?: string }; elements?: OsmElement[] }): Record<OsmInfraKind, LiveMarker[]> {
  const asOf = json.osm3s?.timestamp_osm_base ?? null;
  const out: Record<OsmInfraKind, LiveMarker[]> = { signals: [], towers: [], police: [], firestations: [], sirens: [], speedcams: [], alpr: [] };
  for (const e of json.elements ?? []) {
    const kind = osmInfraKind(e.tags);
    if (!kind || !e.type || e.id === undefined) continue;
    const t = e.tags ?? {};
    const name = tagOr(t, "name", "official_name");
    const m = marker(num(e.lon ?? e.center?.lon), num(e.lat ?? e.center?.lat), asOf, name ?? INFRA_LABEL[kind], {
      osm: `${e.type}/${e.id}`,
      kind: INFRA_LABEL[kind],
      named: name !== null,
      operator: tagOr(t, "operator"),
      heightM: num(t.height),
      uses: kind === "towers" ? commUses(t) : null,
      sirenType: kind === "sirens" ? tagOr(t, "siren:type") : null,
      sirenPurpose: kind === "sirens" ? tagOr(t, "siren:purpose") : null,
    });
    if (m) out[kind].push(m);
  }
  return out;
}

export interface TfrListItem {
  notam_id?: string;
  type?: string;
  facility?: string;
  state?: string;
  description?: string;
  creation_date?: string;
}

const xmlText = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]?.trim() ?? null;
const dms = (v: string) => {
  const m = v.match(/^([0-9.]+)([NSEW])$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? (m[2] === "S" || m[2] === "W" ? -n : n) : null;
};
const utc = (v: string | null) => (v ? `${v}Z` : null);

/** Centre, name, window and ceiling of an FAA temporary flight restriction from its tfr.faa.gov XNOTAM detail XML. */
export function parseTfrXml(xml: string, item: TfrListItem): LiveMarker | null {
  const pts: [number, number][] = [];
  for (const m of xml.matchAll(/<geoLat>([^<]+)<\/geoLat>\s*<geoLong>([^<]+)<\/geoLong>/g)) {
    const lat = dms(m[1].trim());
    const lon = dms(m[2].trim());
    if (lat !== null && lon !== null) pts.push([lon, lat]);
  }
  if (!pts.length) return null;
  const lon = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const upper = num(xmlText(xml, "valDistVerUpper"));
  return marker(lon, lat, utc(xmlText(xml, "dateIssued")), xmlText(xml, "txtLocalName") ?? item.description ?? "TFR", {
    notam: item.notam_id ?? null,
    tfrType: item.type ?? null,
    place: item.description ?? null,
    area: xmlText(xml, "txtName"),
    effective: utc(xmlText(xml, "dateEffective")),
    expires: utc(xmlText(xml, "dateExpire")),
    upperFt: upper,
    upperRef: xmlText(xml, "codeDistVerUpper"),
    facility: item.facility ?? null,
  });
}

const EASTERN = "America/New_York";
const easternOffsetMin = (t: number) => {
  const tz = new Intl.DateTimeFormat("en-US", { timeZone: EASTERN, timeZoneName: "shortOffset" }).formatToParts(new Date(t)).find((x) => x.type === "timeZoneName")?.value ?? "";
  const m = tz.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
};

/** UTC ISO time for a wall-clock time in US Eastern (handles EST/EDT). */
export function easternToIso(y: number, mo: number, d: number, h: number, mi: number): string {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const first = wall - easternOffsetMin(wall) * 60_000;
  return new Date(wall - easternOffsetMin(first) * 60_000).toISOString();
}

export interface BskyFeedItem {
  reason?: unknown;
  post?: {
    uri?: string;
    author?: { handle?: string };
    record?: { text?: string; createdAt?: string; facets?: { features?: { uri?: string }[] }[] };
  };
}

export interface Augusta911Call {
  callType: string;
  location: string;
  calledAt: string | null;
  postedAt: string | null;
  postUrl: string | null;
  coord: [number, number] | null;
}

const AUG_POST = /^(\d{1,2})\/(\d{1,2})\/(\d{4})@(\d{1,2}):(\d{2}) ([AP])M: (.+?) at (.+?)(?: https?:\/\/\S*)?$/s;
const COORD_TEXT = /^(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/;

/** Calls from the Augusta, GA E911 Bluesky author feed (`app.bsky.feed.getAuthorFeed`); reposts and unparseable posts are skipped, repeated posts of one call are merged. */
export function parseAugusta911Feed(json: { feed?: BskyFeedItem[] }): Augusta911Call[] {
  const seen = new Set<string>();
  const out: Augusta911Call[] = [];
  for (const it of json.feed ?? []) {
    const post = it.post;
    const rec = post?.record;
    if (it.reason || !rec?.text) continue;
    const m = rec.text.trim().match(AUG_POST);
    if (!m) continue;
    const mapUri = rec.facets?.flatMap((f) => f.features ?? []).map((f) => f.uri ?? "").find((u) => /[?&]q=/.test(u));
    const q = mapUri ? new URL(mapUri).searchParams.get("q") : null;
    const location = (q ?? m[8]).replace(/\s+/g, " ").replace(/\.{3}$/, "").trim();
    const hour = (Number(m[4]) % 12) + (m[6] === "P" ? 12 : 0);
    const calledAt = easternToIso(Number(m[3]), Number(m[1]), Number(m[2]), hour, Number(m[5]));
    const callType = m[7].replace(/\s+/g, " ").trim();
    const key = `${calledAt}|${callType}|${location}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const c = location.replace(/\s+AUGUSTA\s+GA$/i, "").match(COORD_TEXT);
    const rkey = post?.uri?.split("/").pop();
    out.push({
      callType,
      location,
      calledAt,
      postedAt: rec.createdAt ?? null,
      postUrl: rkey && post?.author?.handle ? `https://bsky.app/profile/${post.author.handle}/post/${rkey}` : null,
      coord: c ? [Number(c[2]), Number(c[1])] : null,
    });
  }
  return out;
}

/** Single-line query for the Augusta GIS address locator: city suffix dropped, "A AND B" written as an intersection "A & B". */
export const augustaGeocodeQuery = (location: string) => location.replace(/\s+AUGUSTA\s+GA$/i, "").replace(/\s+AND\s+/gi, " & ").replace(/\s+/g, " ").trim();

export interface GeocodeHit { lon: number; lat: number; score: number; matched: string }

/** Esri locator scores: ≥ 80 a good match; 60–79 placed but flagged approximate; below 60 not placed. */
export const GEOCODE_GOOD_SCORE = 80;
export const GEOCODE_MIN_SCORE = 60;

/** Map markers for Augusta E911 calls; location is the coordinate in the post or the Augusta GIS locator match, calls without either are dropped. */
export function augusta911Markers(calls: Augusta911Call[], geocode: (query: string) => GeocodeHit | null): LiveMarker[] {
  return calls
    .map((c) => {
      const hit = c.coord ? null : geocode(augustaGeocodeQuery(c.location));
      const [lon, lat] = c.coord ?? (hit ? [hit.lon, hit.lat] : [null, null]);
      const delayMin = c.calledAt && c.postedAt ? Math.round((Date.parse(c.postedAt) - Date.parse(c.calledAt)) / 60_000) : null;
      return marker(lon, lat, c.calledAt, c.callType, {
        agency: "Augusta-Richmond County E911",
        callType: c.callType,
        location: c.location,
        postedAt: c.postedAt,
        postDelayMin: delayMin,
        placedBy: c.coord ? "coordinates in post" : "Augusta GIS address locator",
        matched: hit?.matched ?? null,
        matchScore: hit ? Math.round(hit.score) : null,
        approximate: hit !== null && hit.score < GEOCODE_GOOD_SCORE,
        postUrl: c.postUrl,
      });
    })
    .filter(keep);
}

export interface AccpdFeature {
  attributes?: { Incident_Number?: string | null; Incident_Type?: string | null; Date?: number | null; Lat?: number | null; Lon?: number | null; Call_Source?: string | null; Personnel_Incidentcount?: number | null; ObjectId?: number | null };
}

/** Athens-Clarke PD calls for service from the county's `Incidents_accpd_Public` ArcGIS layer, at the published point; the layer gives a date only, so `observedAt` is local midnight. */
export function parseAccpdIncidents(json: { features?: AccpdFeature[] }): LiveMarker[] {
  return (json.features ?? [])
    .map((f) => {
      const a = f.attributes ?? {};
      const t = num(a.Date);
      return marker(num(a.Lon), num(a.Lat), t === null ? null : new Date(t).toISOString(), a.Incident_Type?.trim() || "Call for service", {
        agency: "Athens-Clarke County Police",
        incident: a.Incident_Number ?? null,
        callType: a.Incident_Type?.trim() || null,
        callSource: a.Call_Source?.trim() || null,
        date: t === null ? null : new Date(t).toLocaleDateString("en-CA", { timeZone: EASTERN }),
        personnel: num(a.Personnel_Incidentcount),
        objectId: num(a.ObjectId),
      });
    })
    .filter(keep);
}

export interface Ga511Camera {
  Id?: number | null;
  Source?: string | null;
  Roadway?: string | null;
  Direction?: string | null;
  Latitude?: number | null;
  Longitude?: number | null;
  Location?: string | null;
  Name?: string | null;
  Views?: { Id?: number | null; Url?: string | null; Status?: string | null; Description?: string | null }[] | null;
}

const GA511_IMAGE = /^https:\/\/511ga\.org\/map\/Cctv\/\d+$/;

/** GDOT traffic cameras from the 511GA developer API (`/api/v2/get/cameras`); imageUrl is the first enabled 511ga.org snapshot view. */
export function parse511Cameras(json: Ga511Camera[] | null | undefined): LiveMarker[] {
  return (Array.isArray(json) ? json : [])
    .map((c) => {
      const views = c.Views ?? [];
      const view = views.find((v) => v.Status === "Enabled" && GA511_IMAGE.test(v.Url ?? ""));
      return marker(num(c.Longitude), num(c.Latitude), null, c.Location?.trim() || c.Name?.trim() || "Traffic camera", {
        camera: c.Name?.trim() || null,
        cameraId: num(c.Id),
        roadway: c.Roadway?.trim() || null,
        direction: c.Direction?.trim() || null,
        source: c.Source?.trim() || null,
        imageUrl: view?.Url ?? null,
        views: views.length,
      });
    })
    .filter(keep);
}

export interface Ga511Event {
  ID?: number | null;
  Organization?: string | null;
  RoadwayName?: string | null;
  DirectionOfTravel?: string | null;
  Description?: string | null;
  Reported?: number | null;
  LastUpdated?: number | null;
  StartDate?: number | null;
  PlannedEndDate?: number | null;
  LanesAffected?: string | null;
  Latitude?: number | null;
  Longitude?: number | null;
  EventType?: string | null;
  IsFullClosure?: boolean | null;
  Severity?: string | null;
  Subtype?: string | null;
}

const unixIso = (s: number | null) => (s === null ? null : new Date(s * 1000).toISOString());

/** 511GA traffic events (`/api/v2/get/event`): roadwork, closures, accidentsAndIncidents, specialEvents, at the event's published latitude/longitude. */
export function parse511Events(json: Ga511Event[] | null | undefined): LiveMarker[] {
  return (Array.isArray(json) ? json : [])
    .map((e) => {
      const type = e.EventType?.trim() || null;
      const road = e.RoadwayName?.trim() || null;
      return marker(num(e.Longitude), num(e.Latitude), unixIso(num(e.LastUpdated) ?? num(e.Reported)), [type ?? "event", road].filter(Boolean).join(" · "), {
        eventId: num(e.ID),
        eventType: type,
        subtype: e.Subtype?.trim() || null,
        roadway: road,
        direction: e.DirectionOfTravel?.trim() || null,
        description: e.Description?.trim().slice(0, 400) || null,
        lanes: e.LanesAffected?.trim() || null,
        fullClosure: typeof e.IsFullClosure === "boolean" ? e.IsFullClosure : null,
        severity: e.Severity?.trim() || null,
        organization: e.Organization?.trim() || null,
        started: unixIso(num(e.StartDate)),
        plannedEnd: unixIso(num(e.PlannedEndDate)),
      });
    })
    .filter(keep);
}

export interface Ga511ViewRow {
  attributes?: {
    Id?: number | null;
    Source?: string | null;
    Roadway?: string | null;
    Direction?: string | null;
    Latitude?: number | null;
    Longitude?: number | null;
    Location?: string | null;
    Name?: string | null;
    View_Id?: number | null;
    View_Url?: string | null;
    View_Status?: string | null;
    View_Description?: string | null;
  };
}

/** Regroups the flattened one-row-per-view Georgia511Cameras_Detailed_ ArcGIS mirror back into the 511GA camera schema. */
export function ga511CamerasFromViewRows(json: { features?: Ga511ViewRow[] }): Ga511Camera[] {
  const byId = new Map<number, Ga511Camera>();
  for (const f of json.features ?? []) {
    const a = f.attributes ?? {};
    const id = num(a.Id);
    if (id === null) continue;
    let cam = byId.get(id);
    if (!cam) {
      cam = { Id: id, Source: a.Source, Roadway: a.Roadway, Direction: a.Direction, Latitude: a.Latitude, Longitude: a.Longitude, Location: a.Location, Name: a.Name, Views: [] };
      byId.set(id, cam);
    }
    cam.Views!.push({ Id: a.View_Id, Url: a.View_Url, Status: a.View_Status, Description: a.View_Description });
  }
  return [...byId.values()];
}

export interface AwcPirepFeature {
  properties?: {
    rawOb?: string; airepType?: string; acType?: string; aircraft?: string; obsTime?: string; receiptTime?: string;
    fltlvl?: number | string; fltlvlType?: string; tbInt1?: string; tbType1?: string; tbFreq1?: string; icgInt1?: string; icgType1?: string;
    temp?: number; wdir?: number; wspd?: number; clouds?: { cover?: string; base?: number | null; top?: number | null }[];
  };
  geometry?: { type?: string; coordinates?: number[] };
}

/** Pilot reports (PIREP/AIREP) from the NOAA Aviation Weather Center data API (GeoJSON), observed within maxAgeH. */
export function parseAwcPireps(json: { features?: AwcPirepFeature[] }, nowMs = Date.now(), maxAgeH = 6): LiveMarker[] {
  return (json.features ?? [])
    .filter((f) => f.geometry?.type === "Point" && f.properties?.obsTime && nowMs - Date.parse(f.properties.obsTime) <= maxAgeH * 3_600_000)
    .map((f) => {
      const p = f.properties ?? {};
      const [lon, lat] = f.geometry?.coordinates ?? [];
      const fl = num(p.fltlvl);
      const raw = p.rawOb?.trim() ?? "";
      const clouds = (p.clouds ?? []).map((c) => [c.cover, c.base ? `${c.base} ft` : "", c.top && c.top < 60_000 ? `top ${c.top} ft` : ""].filter(Boolean).join(" ")).join("; ");
      const turb = [p.tbInt1, p.tbType1, p.tbFreq1].filter(Boolean).join(" ");
      const ice = [p.icgInt1, p.icgType1].filter(Boolean).join(" ");
      return marker(num(lon), num(lat), new Date(Date.parse(String(p.obsTime))).toISOString(), `${p.airepType ?? "PIREP"} ${p.acType ?? ""}`.trim(), {
        reportType: p.airepType ?? null,
        urgent: / UUA /.test(` ${raw} `),
        aircraftType: p.aircraft ?? p.acType ?? null,
        altFt: fl === null || p.fltlvlType === "GRND" ? null : fl * 100,
        turbulence: turb || null,
        icing: ice || null,
        sky: clouds || null,
        tempC: num(p.temp),
        windKt: num(p.wspd),
        windDir: num(p.wdir),
        receivedAt: p.receiptTime ?? null,
        raw: raw || null,
      });
    })
    .filter(keep);
}

export interface EquipmentCategory { id: string; key: string; value: string; label: string; group: string }

const SOCKETS: [string, string][] = [["socket:type1_combo", "CCS1"], ["socket:chademo", "CHAdeMO"], ["socket:nacs", "NACS"], ["socket:tesla_supercharger", "Tesla"], ["socket:type1", "J1772"], ["socket:type2", "Type 2"]];

/** Publicly usable equipment mapped in OpenStreetMap (one marker per element, by category); `observedAt` is the OSM base time of the extract. */
export function parseOsmEquipment(json: { osm3s?: { timestamp_osm_base?: string | null }; elements?: OsmElement[] }, cats: EquipmentCategory[]): LiveMarker[] {
  const asOf = json.osm3s?.timestamp_osm_base ?? null;
  const byTag = new Map(cats.map((c) => [`${c.key}=${c.value}`, c]));
  const out: LiveMarker[] = [];
  for (const e of json.elements ?? []) {
    const t = e.tags ?? {};
    if (!e.type || e.id === undefined || t.access === "private" || t.access === "no") continue;
    const cat = cats.map((c) => byTag.get(`${c.key}=${t[c.key]}`)).find((c) => c);
    if (!cat) continue;
    const name = tagOr(t, "name", "brand");
    const sockets = SOCKETS.filter(([k]) => t[k] && t[k] !== "no").map(([k, l]) => (num(t[k]) === null ? l : `${l} ×${t[k]}`)).join(", ") || null;
    const m = marker(num(e.lon ?? e.center?.lon), num(e.lat ?? e.center?.lat), asOf, name ?? cat.label, {
      osm: `${e.type}/${e.id}`,
      category: cat.id,
      kind: cat.label,
      group: cat.group,
      named: name !== null,
      operator: tagOr(t, "operator", "network"),
      capacity: num(t.capacity),
      fee: tagOr(t, "fee"),
      hours: tagOr(t, "opening_hours"),
      wheelchair: tagOr(t, "wheelchair"),
      sockets,
    });
    if (m) out.push(m);
  }
  return out;
}

/** "1195 WOODLAND AVE NE" → "1100 block WOODLAND AVE NE"; intersections and unnumbered streets are kept as published. */
export function toBlockAddress(addr: string | null | undefined): string | null {
  const a = addr?.replace(/\s+/g, " ").trim();
  if (!a) return null;
  const m = a.match(/^(\d+)[A-Z]?\s+(.+)$/i);
  return m ? `${Math.floor(Number(m[1]) / 100) * 100} block ${m[2]}` : a;
}

const GENERALIZE_DP = 3;
const generalize = (v: number | null) => (v === null ? null : round(v, GENERALIZE_DP));
const inWindow = (t: number | null, sinceMs: number, nowMs: number) => t !== null && t >= sinceMs && t <= nowMs;

export interface ApdCrimeFeature {
  attributes?: { ReportNumber?: string | null; ReportDate?: number | null; OccurredFromDate?: number | null; NIBRS_Offense?: string | null; NIBRS_Bucket?: string | null; Crime_Against?: string | null; Part?: string | null; FireArmInvolved?: string | null; StreetAddress?: string | null; LocationType?: string | null; NhoodName?: string | null; Zone?: string | null; Longitude?: number | null; Latitude?: number | null };
}

/** Atlanta PD NIBRS offences from the city's OpenDataWebsite_Crime_view layer, reported in [sinceMs, nowMs]: block-level address and position rounded to ~110 m; victim, family-violence, bias and gang flags are not carried. */
export function parseApdCrime(json: { features?: ApdCrimeFeature[] }, sinceMs: number, nowMs = Date.now()): LiveMarker[] {
  return (json.features ?? [])
    .map((f) => {
      const a = f.attributes ?? {};
      const t = num(a.ReportDate);
      if (!inWindow(t, sinceMs, nowMs)) return null;
      return marker(generalize(num(a.Longitude)), generalize(num(a.Latitude)), new Date(t!).toISOString(), a.NIBRS_Offense?.trim() || "Reported offence", {
        agency: "Atlanta Police Department",
        offense: a.NIBRS_Offense?.trim() || null,
        bucket: a.NIBRS_Bucket?.trim() || null,
        against: a.Crime_Against?.trim() || null,
        firearm: a.FireArmInvolved ? a.FireArmInvolved.toLowerCase() === "yes" : null,
        block: toBlockAddress(a.StreetAddress),
        premise: a.LocationType?.replace(/_/g, " ").toLowerCase() || null,
        area: [a.NhoodName, a.Zone].filter(Boolean).join(" · ") || null,
        occurredAt: num(a.OccurredFromDate) === null ? null : new Date(num(a.OccurredFromDate)!).toISOString(),
      });
    })
    .filter(keep);
}

export interface DoravilleFeature {
  attributes?: { USER_AGENCY?: string | null; USER_NIBR_DESC?: string | null; USER_BLOCK_ADDRESS?: string | null; USER_PREMISE_DESC?: string | null; USER_CASE_STATUS_DESC?: string | null; USER_INC_REPORT_DATE?: number | null; USER_FROM_DATE?: number | null };
  geometry?: { x?: number; y?: number };
}

/** Doraville PD incidents from the city's Daily_Incidents_WFL1 dashboard layer, reported in [sinceMs, nowMs] (future-dated rows are dropped); block address as published and position rounded to ~110 m; officer names and case numbers are not carried. */
export function parseDoravilleIncidents(json: { features?: DoravilleFeature[] }, sinceMs: number, nowMs = Date.now()): LiveMarker[] {
  return (json.features ?? [])
    .map((f) => {
      const a = f.attributes ?? {};
      const t = num(a.USER_INC_REPORT_DATE);
      if (!inWindow(t, sinceMs, nowMs)) return null;
      return marker(generalize(num(f.geometry?.x)), generalize(num(f.geometry?.y)), new Date(t!).toISOString(), a.USER_NIBR_DESC?.trim() || "Reported incident", {
        agency: "Doraville Police Department",
        offense: a.USER_NIBR_DESC?.trim() || null,
        bucket: null,
        against: null,
        firearm: null,
        block: a.USER_BLOCK_ADDRESS?.replace(/\s+/g, " ").trim() || null,
        premise: a.USER_PREMISE_DESC?.trim().toLowerCase() || null,
        area: a.USER_CASE_STATUS_DESC?.trim().toLowerCase() || null,
        occurredAt: num(a.USER_FROM_DATE) === null ? null : new Date(num(a.USER_FROM_DATE)!).toISOString(),
      });
    })
    .filter(keep);
}

export interface AtlasAgency { agency: string; city: string; county: string; type: string; juris: string; lon: number; lat: number; placedBy: "osm" | "city" | "county"; osm: string | null; tech: { technology: string; vendor: string | null; link: string | null; linkDate: string | null; aos: string }[] }

/** One marker per Georgia agency in EFF's Atlas of Surveillance, listing the technologies documented for it; the point is the agency's facility or its city/county, never a device or vehicle. */
export function atlasMarkers(json: { retrievedAt?: string; agencies?: AtlasAgency[] }): LiveMarker[] {
  return (json.agencies ?? [])
    .map((a) => {
      const techs = [...new Set(a.tech.map((t) => t.technology))];
      const vendors = [...new Set(a.tech.map((t) => t.vendor).filter((v): v is string => !!v))];
      const newest = a.tech.map((t) => (t.linkDate ? Date.parse(t.linkDate) : NaN)).filter(Number.isFinite).sort((x, y) => y - x)[0];
      return marker(a.lon, a.lat, json.retrievedAt ?? null, a.agency, {
        agency: a.agency,
        agencyType: a.type || null,
        jurisdiction: a.juris || null,
        place: [a.city, a.county].filter(Boolean).join(", ") || null,
        technologies: techs.join(", "),
        techCount: a.tech.length,
        vendors: vendors.join(", ") || null,
        newestSource: newest === undefined ? null : new Date(newest).toISOString().slice(0, 10),
        sourceLink: a.tech.find((t) => t.link)?.link ?? null,
        placedBy: a.placedBy,
        osm: a.osm,
      });
    })
    .filter(keep);
}

export interface CoastalWebcamRow {
  attributes?: { Name?: string | null; Latitude?: number | null; Longitude?: number | null; Video_Link?: string | null };
}

/** Players that publish their own embeddable live video: an iframe page, or a plain HLS playlist. */
const WEBCAM_PLAYERS: [RegExp, "iframe" | "hls"][] = [
  [/^https:\/\/live\d*\.brownrice\.com\/embed\/[\w-]+\/?$/, "iframe"],
  [/^https:\/\/manage\.hdrelay\.com\/webPlayer\/iframe\/[\w-]+$/, "iframe"],
  [/^https:\/\/[\w-]+\.streamlock\.net\/[\w./-]+\.m3u8$/, "hls"],
];

/** Public live webcams from GEMA's "Coastal GA WebCams" ArcGIS layer; only https players from known embeddable hosts get a `player`. */
export function parseCoastalWebcams(json: { features?: CoastalWebcamRow[] } | null | undefined): LiveMarker[] {
  return (json?.features ?? [])
    .map(({ attributes: a = {} }) => {
      const url = a.Video_Link?.trim() ?? "";
      const player = WEBCAM_PLAYERS.find(([re]) => re.test(url))?.[1] ?? null;
      return marker(num(a.Longitude), num(a.Latitude), null, a.Name?.trim() || "Webcam", {
        videoUrl: player ? url : null,
        player,
        host: player ? new URL(url).hostname : null,
      });
    })
    .filter(keep);
}

export interface AisStreamMessage {
  MessageType?: string;
  MetaData?: { MMSI?: number; ShipName?: string; latitude?: number; longitude?: number; time_utc?: string };
  Message?: Record<string, { Sog?: number; Cog?: number; TrueHeading?: number; NavigationalStatus?: number; Valid?: boolean } | undefined>;
}

const AIS_NAV_STATUS = [
  "under way using engine", "at anchor", "not under command", "restricted manoeuvrability", "constrained by draught",
  "moored", "aground", "engaged in fishing", "under way sailing",
];
export const AIS_MAX_AGE_S = 15 * 60;
const AIS_POSITION_TYPES = new Set(["PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport"]);

/** aisstream.io `time_utc` ("2026-10-21 14:13:25.445923921 +0000 UTC") as epoch ms. */
export function aisTimeMs(t: string | undefined): number | null {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(\.\d{1,3})?/.exec(t ?? "");
  const ms = m ? Date.parse(`${m[1]}T${m[2]}${m[3] ?? ""}Z`) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Latest aisstream.io position per vessel, positions from the last 15 min only.
 * Class A transponders (required on commercial ships) keep their broadcast name; Class B (mostly private boats) get no name.
 * MMSI is used only to merge reports and is never returned.
 */
/** `vesselId` turns an MMSI into an opaque per-vessel key (`props.vid`) so clients can merge refreshes without seeing the MMSI. */
export function parseAisStream(msgs: AisStreamMessage[], nowMs = Date.now(), vesselId?: (mmsi: number) => string): LiveMarker[] {
  const latest = new Map<number, { at: number; m: LiveMarker }>();
  for (const msg of msgs) {
    if (!AIS_POSITION_TYPES.has(msg.MessageType ?? "")) continue;
    const r = msg.Message?.[msg.MessageType ?? ""];
    const meta = msg.MetaData;
    const at = aisTimeMs(meta?.time_utc);
    if (!r || !meta || typeof meta.MMSI !== "number" || r.Valid === false || at === null || nowMs - at > AIS_MAX_AGE_S * 1000) continue;
    const classA = msg.MessageType === "PositionReport";
    const sog = num(r.Sog);
    const cog = num(r.Cog);
    const hdg = num(r.TrueHeading);
    const nav = classA ? num(r.NavigationalStatus) : null;
    const name = classA ? meta.ShipName?.trim() || "" : "";
    const mk = marker(num(meta.longitude), num(meta.latitude), new Date(at).toISOString(), name || (classA ? "unnamed vessel" : "small craft"), {
      aisClass: classA ? "A" : "B",
      sogKt: sog !== null && sog < 102.3 ? sog : null,
      cog: cog !== null && cog < 360 ? cog : null,
      heading: hdg !== null && hdg < 360 ? hdg : null,
      navStatus: nav !== null && nav < AIS_NAV_STATUS.length ? AIS_NAV_STATUS[nav] : null,
      ...(vesselId ? { vid: vesselId(meta.MMSI) } : {}),
    });
    const prev = latest.get(meta.MMSI);
    if (mk && (!prev || at >= prev.at)) latest.set(meta.MMSI, { at, m: mk });
  }
  return [...latest.values()].map((v) => v.m);
}

/** Merges a vessel refresh into what the client already shows: newest position per `props.vid`, dropping positions older than AIS_MAX_AGE_S. */
export function mergeVessels(prev: LiveMarker[], next: LiveMarker[], nowMs = Date.now()): LiveMarker[] {
  const byId = new Map<string, LiveMarker>();
  const out: LiveMarker[] = [];
  for (const m of [...next, ...prev]) {
    const at = m.observedAt ? Date.parse(m.observedAt) : NaN;
    if (!(nowMs - at <= AIS_MAX_AGE_S * 1000)) continue;
    const id = m.props.vid;
    if (typeof id !== "string") {
      if (next.includes(m)) out.push(m);
      continue;
    }
    const seen = byId.get(id);
    if (!seen || at > Date.parse(seen.observedAt ?? "")) byId.set(id, m);
  }
  return [...out, ...byId.values()];
}

const iso = (sec: number | null) => (sec === null || sec <= 0 ? null : new Date(sec * 1000).toISOString());

/**
 * OpenCelliD cell export rows (radio,mcc,net,area,cell,unit,lon,lat,range,samples,changeable,created,updated,averageSignal)
 * inside the Georgia box. Positions are community-estimated cell centroids, not tower sites, phones or users; `#` lines are comments.
 */
export function parseOpenCellidCsv(text: string): LiveMarker[] {
  const out: LiveMarker[] = [];
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#") || line.startsWith("radio,")) continue;
    const c = line.split(",");
    if (c.length < 13) continue;
    const m = marker(num(c[6]), num(c[7]), iso(num(c[12])), `${c[0]} ${c[1]}-${c[2]}`, {
      radio: c[0] || null,
      mcc: num(c[1]),
      mnc: num(c[2]),
      area: num(c[3]),
      cell: num(c[4]),
      rangeM: num(c[8]),
      samples: num(c[9]),
      firstSeen: iso(num(c[11])),
    });
    if (m) out.push(m);
  }
  return out;
}
