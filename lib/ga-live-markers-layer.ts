import { Popup } from 'maplibre-gl';
import { airframeModel, faaSpec, fgAirframe, fgAirframeId, fgLivery, FAA_ACD, FAA_HELI } from './ga-live-markers/airframe';
import FG_AIRFRAMES from './ga-live-markers/fg-airframes.json';
import { aircraftAltitude, altTag, vRateTag } from './ga-live-markers/altitude';
const FG_MODELS = FG_AIRFRAMES.models;
import type { Map as MapLibreMap } from 'maplibre-gl';
import { insideRing, loadGaWallRing, offset, type LngLat } from './ga-patrol-3d';
import { reportGaFeed } from './ga-live-status';
import { gaModelPosition, setGaDeckGroup, type GaDeckItem, type RGBA } from './ga-deck-overlay';
import { hexToRgba } from './ga-point-colors';
import type { GaIconShape } from './ga-marker-icons';
import type { GaModelKind } from './ga-mesh-models';
import { box } from './ga-orbital-layer';
import { setGaBuildingFlags } from './ga-building-flags';
import { mergeVessels, type LiveLayer, type LiveMarker, type LiveValue } from './ga-live-markers/parse';
import type { CameraState } from './ga-live-markers/snapshot';
import { createAircraftPredictor } from './ga-live-markers/ekf-client';
import { registerAircraftSnapshot } from './ga-live-markers/export-snapshot';
import type { EkfMeasurement } from './ga-live-markers/ekf';
import { CRIME_STROBE_BLUE, CRIME_STROBE_RED, CRIME_TRIANGLE_LAYERS, hasActiveStrobe, STROBE_MS, strobeKey, strobeSince, TOWER_STROBE } from './ga-live-markers/strobe';
import { LIVE_FEED_LAYERS, liveCeiling } from './ga-live-markers/ceiling';
import { bboxParam, covers, viewWindow, VIEW_WINDOW_LAYERS, VIEW_WINDOW_MAX_MARKERS, VIEW_WINDOW_MIN_ZOOM, type Bbox } from './ga-live-markers/view-window';
import { isTouchDevice } from './map/touch-gpu-budget';
/** Moving public feeds (aircraft, vessels, buses) share one bright cyan so they stand out as live tracks. */
export const LIVE_TRACK_CYAN = '#00ffff';
const OPENCELLID_RECENT_DAYS = 7;
const opencellidRecent = (m: LiveMarker, now: number) => !!m.observedAt && now - Date.parse(m.observedAt) < OPENCELLID_RECENT_DAYS * 86_400_000;

interface Payload {
  generatedAt?: string;
  refreshSeconds?: number;
  source?: string;
  sourceUrl?: string;
  feeds?: { id: string; count: number | null; unplaced?: number | null; error: string | null }[];
  markers?: LiveMarker[];
  /** With `bbox`: markers statewide, and how many fell inside the window before the limit. */
  total?: number;
  inWindow?: number;
  error?: string;
}

const viewBox = (map: MapLibreMap): Bbox => {
  const b = map.getBounds();
  return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
};

interface Spec {
  label: string;
  color: string;
  stroke: string;
  radiusPx: number;
  z: number;
  refreshMs: number;
  iconPx: number;
  icon: (m: LiveMarker) => { shape: GaIconShape; angle?: number };
  labelMinZoom?: number;
  tag?: (m: LiveMarker) => string;
  title: (m: LiveMarker) => string;
  rows: (p: Record<string, LiveValue>) => [string, string][];
  detail: (ms: LiveMarker[]) => string;
  dateOnly?: boolean;
  colorOf?: (m: LiveMarker) => string;
}

const KT_TO_MS = 0.514444;
const heading = (v: LiveValue) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
const toIcon = ({ shape, angle }: { shape: GaIconShape; angle?: number }) => ({ icon: shape, angle });
const DEAD_RECKON_MAX_S = 30;
const finite = (v: LiveValue | undefined) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Same height the label shows (feet → metres), so the model and its altitude readout always agree. */
function aircraftMslM(m: LiveMarker): number | null {
  const a = aircraftAltitude(m.props);
  return a === null ? null : a.ft * 0.3048;
}
const shapeRow = (type: LiveValue | undefined, category: LiveValue | undefined, sized: string): [string, string] => {
  const id = fgAirframeId(type, category);
  const fg = FG_MODELS.find((m) => m.id === id);
  const own = fgAirframe(type)?.id === id;
  const name = fg ? fg.repo.split('/').pop() : id;
  return ['3D shape', `FlightGear ${name} model (volunteer-built, ${fg?.license ?? 'GPL'})${own ? '' : ', closest verified shape for this type'}, ${sized}; not a manufacturer drawing`];
};
const faaRows = (type: LiveValue | undefined, category?: LiveValue): [string, string][] => {
  const f = faaSpec(type);
  if (!f) return [['FAA dimensions', 'type not in the FAA Aircraft Characteristics Database or heliport table; size approximate'], shapeRow(type, category, 'at its class\'s typical length')];
  if (f.rotor) return [
    ['FAA model', `${f.model} (${FAA_HELI.source})`],
    ['Length · rotor · height', `${f.lengthFt} ft · ${f.spanFt} ft · ${f.tailFt} ft (3D model drawn to these)`],
    ['Engines', `${f.engines ?? '?'}× ${f.engine.toLowerCase()}`],
    shapeRow(type, category, 'stretched to the FAA size above'),
  ];
  return [
    ['FAA model', f.model],
    ['Length · wingspan · tail', `${f.lengthFt} ft · ${f.spanFt} ft · ${f.tailFt} ft (3D model drawn to these)`],
    ['FAA group · wake', `ADG ${f.adg ?? '—'} · ${f.wake ?? '—'} · ${f.engines ?? '?'}× ${f.engine.toLowerCase()}`],
    shapeRow(type, category, 'stretched to the FAA size above'),
  ];
};
const STROBE_RECHECK_MS = 60_000;
const TICK_MS = 1_000;
/** Aircraft redraw cadence: 4 Hz on desktop, 1 Hz on touch devices (each redraw rebuilds the deck.gl aircraft group). */
/** Desktop asks the EKF worker for positions every animation frame; touch devices stay at 1 Hz to spare the GPU. */
const AIRCRAFT_FRAME_SYNC = !(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
const fmt = (v: LiveValue, unit = '') => (v === null || v === undefined || v === '' ? '' : `${v}${unit}`);
const countBy = (ms: LiveMarker[], key: string) => {
  const c = new Map<string, number>();
  for (const m of ms) c.set(String(m.props[key] ?? 'unknown'), (c.get(String(m.props[key] ?? 'unknown')) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ');
};

const lowGps = (m: LiveMarker) => typeof m.props.gpsNacp === 'number' && m.props.gpsNacp <= 7;

const osmRows = (p: Record<string, LiveValue>): [string, string][] => [
  ['Operator', fmt(p.operator)],
  ['Height', fmt(p.heightM, ' m')],
  ['Uses', fmt(p.uses)],
  ['Siren type', fmt(p.sirenType)],
  ['Purpose', fmt(p.sirenPurpose)],
  ['OSM', fmt(p.osm)],
];
const osmTag = (m: LiveMarker) => (m.props.named ? m.label : '');
const OSM_REFRESH_MS = 30 * 60_000;
const tfrState = (p: Record<string, LiveValue>, now = Date.now()) => {
  const from = Date.parse(String(p.effective ?? ''));
  const to = Date.parse(String(p.expires ?? ''));
  if (Number.isFinite(to) && to < now) return 'expired';
  if (Number.isFinite(from) && from > now) return 'scheduled';
  return 'active';
};
const when = (v: LiveValue) => (typeof v === 'string' && v ? new Date(v).toLocaleString() : '');
const topCounts = (ms: LiveMarker[], key: string, n: number) => countBy(ms, key).split(', ').slice(0, n).join(', ');

const EQUIPMENT_COLOR: Record<string, string> = {
  'Vehicles & charging': '#22d3ee', 'Bikes & scooters': '#a3e635', 'Buses & trains': '#facc15', 'Aviation & water': '#93c5fd',
  'Emergency equipment': '#f87171', Health: '#f472b6', 'Money & mail': '#fb923c', 'Public facilities': '#c4b5fd', 'Parks & recreation': '#4ade80',
};
const EQUIPMENT_ICON: Record<string, GaIconShape> = {
  'Vehicles & charging': 'vehicle', 'Bikes & scooters': 'scooter', 'Buses & trains': 'station', 'Aviation & water': 'airspace',
  'Emergency equipment': 'beacon', Health: 'shield', 'Money & mail': 'house', 'Public facilities': 'house', 'Parks & recreation': 'signal',
};
const PLACED_BY: Record<string, string> = { osm: "agency facility mapped in OpenStreetMap", city: "centre of the agency's city (Census)", county: "centre of the agency's county (Census)" };

const SPECS: Record<LiveLayer, Spec> = {
  equipment: {
    label: 'Public equipment people use (OSM, 51 categories)', color: '#22d3ee', stroke: '#0f172a', radiusPx: 2.2, z: 13, refreshMs: OSM_REFRESH_MS,
    iconPx: 12, labelMinZoom: 15, dateOnly: true,
    icon: (m) => ({ shape: EQUIPMENT_ICON[String(m.props.group)] ?? 'station' }),
    colorOf: (m) => EQUIPMENT_COLOR[String(m.props.group)] ?? '#22d3ee',
    tag: osmTag,
    title: (m) => `${String(m.props.kind ?? 'EQUIPMENT').toUpperCase()} · ${m.label}`,
    rows: (p) => [
      ['Category', `${fmt(p.kind)} · ${fmt(p.group)}`],
      ['Operator', fmt(p.operator)],
      ['Connectors', fmt(p.sockets)],
      ['Capacity', fmt(p.capacity)],
      ['Fee', fmt(p.fee)],
      ['Hours', fmt(p.hours)],
      ['Wheelchair', fmt(p.wheelchair)],
      ['Status', 'fixed location as mapped, not a live reading'],
      ['OSM', fmt(p.osm)],
    ],
    detail: (ms) => `${new Set(ms.map((m) => m.props.category)).size} categories · ${topCounts(ms, 'kind', 4)} · fixed locations`,
  },
  policereports: {
    label: 'Police-reported offences, last 20 days (Atlanta PD, Doraville PD)', color: '#e11d48', stroke: '#1e3a8a', radiusPx: 2.6, z: 27, refreshMs: 30 * 60_000,
    iconPx: 12, labelMinZoom: 16,
    icon: () => ({ shape: 'alert' }),
    tag: (m) => m.label,
    title: (m) => `${String(m.props.agency ?? 'POLICE').toUpperCase()} · ${m.label}`,
    rows: (p) => [
      ['Offence', fmt(p.offense)],
      ['Group', [p.bucket, p.against ? `against ${String(p.against).toLowerCase()}` : ''].filter(Boolean).join(' · ')],
      ['Firearm', p.firearm === null || p.firearm === undefined ? '' : p.firearm ? 'involved' : 'not involved'],
      ['Where', fmt(p.block)],
      ['Premise', fmt(p.premise)],
      ['Area / status', fmt(p.area)],
      ['Occurred', when(p.occurredAt)],
      ['Position', 'block level, rounded to about 110 m'],
    ],
    detail: (ms) => (ms.length ? `${countBy(ms, 'agency')} · top: ${topCounts(ms, 'offense', 3)}` : 'no reports in the last 20 days'),
  },
  policetech: {
    label: 'Police surveillance tech by agency (EFF Atlas of Surveillance)', color: '#f97316', stroke: '#1e3a8a', radiusPx: 4.5, z: 33, refreshMs: 24 * 3600_000,
    iconPx: 18, labelMinZoom: 10, dateOnly: true,
    icon: () => ({ shape: 'scan' }),
    tag: (m) => `${m.props.techCount}`,
    title: (m) => `SURVEILLANCE TECH · ${m.label}`,
    rows: (p) => [
      ['Technologies', fmt(p.technologies)],
      ['Records', fmt(p.techCount)],
      ['Vendors', fmt(p.vendors)],
      ['Agency', `${fmt(p.agencyType)} · ${fmt(p.jurisdiction)}`],
      ['Place', fmt(p.place)],
      ['Newest source', fmt(p.newestSource)],
      ['Position', PLACED_BY[String(p.placedBy)] ?? ''],
      ['Note', 'agency-level record from news and public documents · no device or vehicle positions'],
    ],
    detail: (ms) => `${ms.length} agencies · ${ms.reduce((n, m) => n + (Number(m.props.techCount) || 0), 0)} technology records`,
  },
  gdotcams: {
    label: 'GDOT traffic cameras (511GA)', color: '#1d4ed8', stroke: '#ef4444', radiusPx: 3.5, z: 24, refreshMs: 60 * 60_000,
    iconPx: 16, labelMinZoom: 15, dateOnly: true,
    icon: () => ({ shape: 'camera' }),
    tag: (m) => String(m.props.camera ?? ''),
    title: (m) => `GDOT CAMERA · ${m.label}`,
    rows: (p) => [
      ['Camera', fmt(p.camera)],
      ['Roadway', `${fmt(p.roadway)}${p.direction ? ` · ${p.direction}` : ''}`],
      ['Image', p.imageUrl ? 'live picture from 511ga.org, checked and refreshed every 60 s while open' : 'no enabled view published by GDOT'],
      ['Video', "GDOT video plays only on 511ga.org (its streams need 511GA's own short-lived access tokens), so this shows the live picture 511GA itself refreshes every 60 s"],
    ],
    detail: (ms) => {
      const n = (s: CameraState) => ms.filter((m) => cameraState(m) === s).length;
      return `${n('live')} verified live (blue) · ${n('offline')} with no live picture (gray) · ${ms.length - n('live') - n('offline')} not checked yet (amber), zoom in to check`;
    },
  },
  ga511events: {
    label: 'Road events (511GA)', color: '#f59e0b', stroke: '#111827', radiusPx: 4.5, z: 28, refreshMs: 5 * 60_000,
    iconPx: 18, labelMinZoom: 12,
    icon: () => ({ shape: 'alert' }),
    tag: (m) => String(m.props.eventType ?? ''),
    title: (m) => `511GA EVENT · ${m.label}`,
    rows: (p) => [
      ['Type', `${fmt(p.eventType)}${p.subtype ? ` · ${p.subtype}` : ''}`],
      ['Road', `${fmt(p.roadway)}${p.direction ? ` · ${p.direction}` : ''}`],
      ['Lanes', `${fmt(p.lanes)}${p.fullClosure ? ' · FULL CLOSURE' : ''}`],
      ['Details', fmt(p.description)],
      ['Severity', fmt(p.severity)],
    ],
    detail: (ms) => `${ms.length} events · ${ms.filter((m) => m.props.fullClosure === true).length} full closures`,
  },
  augusta911: {
    label: 'Augusta E911 calls, last 20 days', color: '#ef4444', stroke: '#1d4ed8', radiusPx: 4.5, z: 29, refreshMs: 2 * 60_000,
    iconPx: 20, labelMinZoom: 12,
    icon: () => ({ shape: 'alert' }),
    tag: (m) => m.label,
    title: (m) => `AUGUSTA E911 · ${m.label}`,
    rows: (p) => [
      ['Location', fmt(p.location)],
      ['Posted', when(p.postedAt)],
      ['Post delay', fmt(p.postDelayMin, ' min after call time')],
      ['Placed by', `${fmt(p.placedBy)}${p.approximate ? ' · APPROXIMATE' : ''}`],
      ['Matched', fmt(p.matched)],
      ['Match score', fmt(p.matchScore)],
    ],
    detail: (ms) => (ms.length ? `${topCounts(ms, 'callType', 3)} · ${ms.filter((m) => m.props.approximate).length} approximate` : 'no calls posted in the last 20 days'),
  },
  athens911: {
    label: 'Athens-Clarke PD calls, last 20 days', color: '#2563eb', stroke: '#ef4444', radiusPx: 3, z: 28, refreshMs: 30 * 60_000,
    iconPx: 14, labelMinZoom: 15, dateOnly: true,
    icon: () => ({ shape: 'beacon' }),
    tag: (m) => m.label,
    title: (m) => `ATHENS-CLARKE PD · ${m.label}`,
    rows: (p) => [
      ['Incident', fmt(p.incident)],
      ['Call source', fmt(p.callSource)],
      ['Date', `${fmt(p.date)} (date only, no time published)`],
      ['Personnel', fmt(p.personnel)],
      ['Position', 'exact point published by Athens-Clarke County'],
    ],
    detail: (ms) => {
      const newest = ms.reduce((a, m) => (String(m.props.date ?? '') > a ? String(m.props.date) : a), '');
      return ms.length ? `${ms.filter((m) => m.props.callSource === '911').length} via 911 · newest date ${newest} · unfiltered` : 'no calls dated in the last 20 days';
    },
  },
  tfr: {
    label: 'FAA flight restrictions (TFR)', color: '#ef4444', stroke: '#1e3a8a', radiusPx: 5, z: 34, refreshMs: 5 * 60_000,
    iconPx: 26, labelMinZoom: 6,
    icon: () => ({ shape: 'airspace' }),
    tag: (m) => `TFR ${m.props.notam ?? ''} · ${tfrState(m.props)}`,
    title: (m) => `FAA TFR ${m.props.notam ?? ''} · ${m.label}`,
    rows: (p) => [
      ['Type', fmt(p.tfrType)],
      ['Status', tfrState(p)],
      ['Area', fmt(p.area)],
      ['Where', fmt(p.place)],
      ['From', when(p.effective)],
      ['Until', when(p.expires)],
      ['Ceiling', p.upperFt === null ? '' : `${p.upperFt} ft ${p.upperRef === 'HEI' ? 'above ground' : String(p.upperRef ?? '')}`.trim()],
      ['ARTCC', fmt(p.facility)],
      ['Position', 'centre of the restricted area'],
    ],
    detail: (ms) => (ms.length ? `${ms.filter((m) => tfrState(m.props) === 'active').length} active · ${ms.filter((m) => tfrState(m.props) === 'scheduled').length} scheduled` : 'none listed for Georgia'),
  },
  police: {
    label: 'Police facilities (OSM)', color: '#2563eb', stroke: '#ef4444', radiusPx: 4, z: 26, refreshMs: OSM_REFRESH_MS,
    iconPx: 18, labelMinZoom: 11, icon: () => ({ shape: 'shield' }), tag: osmTag,
    title: (m) => `POLICE FACILITY · ${m.label}`, rows: osmRows,
    detail: (ms) => `${ms.filter((m) => m.props.named).length} named · mapped locations, not vehicles`,
  },
  firestations: {
    label: 'Fire stations (OSM)', color: '#ef4444', stroke: '#1d4ed8', radiusPx: 4, z: 25, refreshMs: OSM_REFRESH_MS,
    iconPx: 16, labelMinZoom: 12, icon: () => ({ shape: 'house' }), tag: osmTag,
    title: (m) => `FIRE STATION · ${m.label}`, rows: osmRows,
    detail: (ms) => `${ms.filter((m) => m.props.named).length} named · mapped locations`,
  },
  sirens: {
    label: 'Outdoor warning sirens (OSM)', color: '#f43f5e', stroke: '#2563eb', radiusPx: 3.5, z: 24, refreshMs: OSM_REFRESH_MS,
    iconPx: 16, labelMinZoom: 12, icon: () => ({ shape: 'siren' }), tag: osmTag,
    title: (m) => `WARNING SIREN · ${m.label}`, rows: osmRows,
    detail: () => 'mapped locations · not siren activations',
  },
  towers: {
    label: 'Communication towers (OSM)', color: '#ff00ff', stroke: '#0b0e14', radiusPx: 4, z: 15, refreshMs: OSM_REFRESH_MS,
    iconPx: 16, icon: () => ({ shape: 'tower' }),
    title: (m) => `COMM TOWER · ${m.label}`, rows: osmRows,
    detail: (ms) => `${ms.filter((m) => m.props.operator).length} with operator tagged · mapped locations`,
  },
  speedcams: {
    label: 'Speed cameras (OSM)', color: '#3b82f6', stroke: '#ef4444', radiusPx: 3, z: 23, refreshMs: OSM_REFRESH_MS,
    iconPx: 14, labelMinZoom: 12, icon: () => ({ shape: 'camera' }), tag: osmTag,
    title: (m) => `SPEED CAMERA · ${m.label}`, rows: (p) => [...osmRows(p), ['Video', 'none published · OpenStreetMap location record only']],
    detail: () => 'fixed camera locations · no speed readings',
  },
  alpr: {
    label: 'Plate-reader camera locations (OSM)', color: '#dc2626', stroke: '#1e40af', radiusPx: 3, z: 22, refreshMs: OSM_REFRESH_MS,
    iconPx: 13, icon: () => ({ shape: 'camera' }),
    title: () => 'PLATE-READER CAMERA (location only)', rows: (p) => [...osmRows(p), ['Video', 'none published · OpenStreetMap location record only']],
    detail: (ms) => `${ms.filter((m) => m.props.operator).length} with operator tagged · fixed positions only, no plate reads`,
  },
  signals: {
    label: 'Traffic signals (OSM)', color: '#60a5fa', stroke: '#1e3a8a', radiusPx: 2, z: 14, refreshMs: OSM_REFRESH_MS,
    iconPx: 9, icon: () => ({ shape: 'signal' }),
    title: () => 'TRAFFIC SIGNAL', rows: osmRows,
    detail: () => 'signal-preemption points · locations only, no signal state',
  },
  webcams: {
    label: 'Live webcams with public video (GEMA coastal list)', color: '#22d3ee', stroke: '#ff2bd6', radiusPx: 5, z: 35, refreshMs: 60 * 60_000,
    iconPx: 20, labelMinZoom: 9, dateOnly: true,
    icon: () => ({ shape: 'camera' }),
    tag: (m) => m.label,
    title: (m) => `LIVE WEBCAM · ${m.label}`,
    rows: (p) => [
      ['Video', p.player ? `live video from the owner's player (${fmt(p.host)})` : 'no embeddable player published'],
      ['Listed by', 'Georgia Emergency Management (GEMA) ArcGIS layer'],
    ],
    detail: (ms) => `${ms.filter((m) => m.props.player).length} with an embeddable live video player · camera owners' own streams`,
  },
  aircraft: {
    label: 'Aircraft (ADS-B)', color: LIVE_TRACK_CYAN, stroke: '#0369a1', radiusPx: 4.5, z: 33, refreshMs: 10_000,
    iconPx: 26, labelMinZoom: 0,
    icon: (m) => ({ shape: 'aircraft', angle: heading(m.props.track) }),
    tag: (m) => [m.label === 'no callsign' ? '' : m.label, altTag(m.props)].filter(Boolean).join(' · '),
    title: (m) => `AIRCRAFT · ${m.label}`,
    rows: (p) => [
      ['Type', fmt(p.type)],
      ['Altitude (GNSS, above sea level)', p.onGround ? 'on the ground' : fmt(p.altMslFt, ' ft (GNSS height − GEOID18)')],
      ['Pressure altitude', p.onGround ? 'on the ground' : fmt(p.altFt, ' ft')],
      ['Vertical rate', p.onGround ? 'on the ground' : vRateTag(p) || (finite(p.vRateFpm) === null ? '—' : 'level (under 100 fpm)')],
      ['3D model and label height', p.onGround ? 'on the ground' : ((a) => (a ? `${a.ft.toLocaleString('en-US')} ft ${a.ref === 'MSL' ? 'above mean sea level (GNSS − GEOID18)' : 'pressure altitude (no GNSS altitude reported)'}` : '—'))(aircraftAltitude(p))],
      ['Ground speed', fmt(p.gsKt, ' kt')],
      ['Track', fmt(p.track, '°')],
      ['Emergency', fmt(p.emergency)],
      ['GPS accuracy (NACp)', fmt(p.gpsNacp)],
      ['Position', 'moved forward each second from the last report using speed and track'],
      ...faaRows(p.type, p.category),
      ['Colour', "the airline's FlightGear livery when the callsign starts with an ICAO airline code that has one (e.g. DAL, UAL, CLX), otherwise the model's sample paint; volunteer-painted, and the FAA and ADS-B don't publish an aircraft's real colours"],
    ],
    detail: (ms) => `${ms.filter((m) => !m.props.onGround).length} airborne · ${ms.filter((m) => m.props.onGround).length} on ground · ${ms.filter(lowGps).length} with low GPS accuracy · PIA/LADD aircraft removed · 3D sizes from ${FAA_ACD.source} (retrieved ${FAA_ACD.retrievedAt.slice(0, 10)}) and ${FAA_HELI.source}, height above sea level from GNSS altitude`,
  },
  vessels: {
    label: 'Ships and boats (AIS, aisstream.io)', color: LIVE_TRACK_CYAN, stroke: '#134e4a', radiusPx: 4, z: 32, refreshMs: 60_000,
    iconPx: 20, labelMinZoom: 10,
    icon: (m) => (heading(m.props.heading ?? m.props.cog) === undefined ? { shape: 'vehicle' } : { shape: 'heading', angle: heading(m.props.heading ?? m.props.cog) }),
    tag: (m) => (m.props.aisClass === 'A' ? m.label : ''),
    title: (m) => `VESSEL · ${m.label}`,
    rows: (p) => [
      ['AIS class', p.aisClass === 'A' ? 'A (commercial / passenger ships)' : 'B (mostly private boats · name hidden)'],
      ['Speed', fmt(p.sogKt, ' kt')],
      ['Course', fmt(p.cog, '°')],
      ['Heading', fmt(p.heading, '°')],
      ['Status', fmt(p.navStatus)],
      ['Source', 'public AIS broadcast relayed by aisstream.io · not for navigation'],
    ],
    detail: (ms) => `${ms.filter((m) => m.props.aisClass === 'A').length} Class A · ${ms.filter((m) => m.props.aisClass === 'B').length} Class B · ${ms.filter((m) => Number(m.props.sogKt) >= 0.5).length} under way · positions from the last 15 min`,
  },
  transit: {
    label: 'Transit buses (GTFS-RT)', color: LIVE_TRACK_CYAN, stroke: '#78350f', radiusPx: 4, z: 32, refreshMs: 20_000,
    iconPx: 20, labelMinZoom: 11,
    icon: (m) => (heading(m.props.bearing) === undefined ? { shape: 'vehicle' } : { shape: 'heading', angle: heading(m.props.bearing) }),
    tag: (m) => (m.props.route ? `${m.props.agency} ${m.props.route}` : String(m.props.agency)),
    title: (m) => `${String(m.props.agency).toUpperCase()} · ${m.label}`,
    rows: (p) => [['Vehicle', fmt(p.vehicle)], ['Speed', fmt(p.speedMph, ' mph')], ['Bearing', fmt(p.bearing, '°')]],
    detail: (ms) => `${countBy(ms, 'agency')} · ${new Set(ms.map((m) => `${m.props.agency}:${m.props.route}`)).size} routes running`,
  },
  micromobility: {
    label: 'Parked scooters/bikes (GBFS)', color: '#a3e635', stroke: '#365314', radiusPx: 2.4, z: 31, refreshMs: 60_000,
    iconPx: 12, icon: () => ({ shape: 'scooter' }),
    title: (m) => `SHARED ${String(m.props.vehicleType ?? 'vehicle').toUpperCase()} · ${m.label}`,
    rows: (p) => [['Status', p.disabled ? 'disabled' : 'available'], ['Range', fmt(p.rangeKm, ' km')]],
    detail: (ms) => `${countBy(ms, 'operator')} · City of Atlanta · reserved ones hidden`,
  },
  stations: {
    label: 'Weather/hydro stations (IEM)', color: '#93c5fd', stroke: '#1e3a8a', radiusPx: 3.5, z: 20, refreshMs: 5 * 60_000,
    iconPx: 14, icon: () => ({ shape: 'station' }),
    title: (m) => `STATION · ${m.label}`,
    rows: (p) => [
      ['ID', `${fmt(p.station)} (${fmt(p.network)})`],
      ['Temperature', fmt(p.tempF, ' °F')],
      ['Dew point', fmt(p.dewF, ' °F')],
      ['Humidity', fmt(p.rh, ' %')],
      ['Wind', p.windKt === null ? '' : `${p.windKt} kt${p.windDir === null ? '' : ` from ${p.windDir}°`}${p.gustKt ? `, gust ${p.gustKt} kt` : ''}`],
      ['Rain today', fmt(p.precipDayIn, ' in')],
    ],
    detail: (ms) => countBy(ms, 'network').replace(/GA_/g, ''),
  },
  opencellid: {
    label: 'Cell sites (OpenCelliD, CC BY-SA 4.0)', color: LIVE_TRACK_CYAN, stroke: '#0f172a', radiusPx: 2, z: 14, refreshMs: 60 * 60_000,
    iconPx: 9, labelMinZoom: 15,
    icon: () => ({ shape: 'tower' }),
    tag: (m) => String(m.label),
    title: (m) => `CELL SITE · ${m.label}`,
    rows: (p) => [
      ['Radio', fmt(p.radio)], ['Network (MCC-MNC)', `${fmt(p.mcc)}-${fmt(p.mnc)}`], ['Area code (LAC/TAC)', fmt(p.area)], ['Cell ID', fmt(p.cell)],
      ['Estimated range', fmt(p.rangeM, ' m')], ['Measurements', fmt(p.samples)], ['First seen', fmt(p.firstSeen)],
      ['Position', 'estimated from community measurements; not a tower site, phone or user · several cells can share one tower'],
      ['Pulse', `cell re-observed by OpenCelliD contributors in the last ${OPENCELLID_RECENT_DAYS} days`],
      ['Credit', 'Cell tower data from OpenCellID (opencellid.org) · CC BY-SA 4.0'],
    ],
    detail: (ms) => {
      const recent = ms.filter((m) => opencellidRecent(m, Date.now())).length;
      const radios = [...ms.reduce((a, m) => a.set(String(m.props.radio), (a.get(String(m.props.radio)) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n.toLocaleString('en-US')} ${r}`).join(', ');
      return `${ms.length.toLocaleString('en-US')} cells (${radios}) · ${recent} re-observed in the last ${OPENCELLID_RECENT_DAYS} days · estimated positions, not tower sites · Cell tower data from OpenCellID, CC BY-SA 4.0`;
    },
  },
  celltowers: {
    label: 'Cell towers (HIFLD / FCC licences)', color: LIVE_TRACK_CYAN, stroke: '#0f172a', radiusPx: 3, z: 16, refreshMs: 60 * 60_000,
    iconPx: 16, labelMinZoom: 12, dateOnly: true,
    icon: () => ({ shape: 'tower' }),
    tag: (m) => String(m.props.licensee ?? ''),
    title: (m) => `CELL TOWER · ${m.label}`,
    rows: (p) => [
      ['Licensee', fmt(p.licensee)], ['Call sign', fmt(p.callsign)], ['Structure', fmt(p.structure)], ['Overall height', fmt(p.heightM, ' m')],
      ['County', fmt(p.county)], ['Licence status', fmt(p.licenceStatus)],
      ['Pulse', 'decorative only: tower locations are fixed registration data, not live signal or phone activity'],
    ],
    detail: (ms) => `${ms.length} towers · ${new Set(ms.map((m) => m.props.licensee)).size} licensees · HIFLD data last edited 2025-08-25`,
  },
  quakes: {
    label: 'Earthquakes, last 30 days (USGS)', color: '#c084fc', stroke: '#4c1d95', radiusPx: 4, z: 30, refreshMs: 60_000,
    iconPx: 22, labelMinZoom: 6,
    icon: () => ({ shape: 'quake' }),
    tag: (m) => (m.props.mag === null ? '' : `M${Number(m.props.mag).toFixed(1)}`),
    title: (m) => `EARTHQUAKE · ${m.label}`,
    rows: (p) => [['Magnitude', fmt(p.mag)], ['Depth', fmt(p.depthKm, ' km')], ['Event type', fmt(p.eventType)], ['Review status', fmt(p.status)]],
    detail: (ms) => (ms.length ? `largest M${Math.max(...ms.map((m) => Number(m.props.mag) || 0)).toFixed(1)} · USGS ComCat` : 'none recorded in the last 30 days · USGS ComCat'),
  },
  pireps: {
    label: 'Pilot reports, last 6 h (NOAA AWC)', color: '#fbbf24', stroke: '#78350f', radiusPx: 4, z: 31, refreshMs: 5 * 60_000,
    iconPx: 20, labelMinZoom: 7,
    icon: () => ({ shape: 'alert' }),
    tag: (m) => [m.props.urgent ? 'URGENT' : '', m.props.turbulence ? `TB ${m.props.turbulence}` : '', m.props.icing ? `ICE ${m.props.icing}` : ''].filter(Boolean).join(' · '),
    title: (m) => `${m.props.urgent ? 'URGENT ' : ''}PILOT REPORT · ${m.label}`,
    rows: (p) => [
      ['Aircraft type', fmt(p.aircraftType)],
      ['Altitude', fmt(p.altFt, ' ft')],
      ['Turbulence', fmt(p.turbulence)],
      ['Icing', fmt(p.icing)],
      ['Sky', fmt(p.sky)],
      ['Temperature', fmt(p.tempC, ' °C')],
      ['Wind', p.windKt === null || p.windKt === undefined ? '' : `${p.windKt} kt${p.windDir === null || p.windDir === undefined ? '' : ` from ${p.windDir}°`}`],
      ['Report', fmt(p.raw)],
    ],
    detail: (ms) => `${ms.filter((m) => m.props.urgent).length} urgent · ${ms.filter((m) => m.props.turbulence && !/^NEG/.test(String(m.props.turbulence))).length} with turbulence · ${ms.filter((m) => m.props.icing && !/^NEG/.test(String(m.props.icing))).length} with icing · crew reports, not measurements`,
  },
  streamgauges: {
    label: 'USGS stream gauges', color: '#2dd4bf', stroke: '#134e4a', radiusPx: 3.2, z: 18, refreshMs: 5 * 60_000,
    iconPx: 14, icon: () => ({ shape: 'gauge' }),
    title: (m) => `USGS GAUGE · ${m.label}`,
    rows: (p) => [['Site', fmt(p.site)], ['Gage height', fmt(p.gageHeightFt, ` ${p.unit ?? 'ft'}`)], ['Status', p.provisional ? 'provisional (not yet reviewed)' : 'approved']],
    detail: () => 'latest gage height · provisional data',
  },
};

const bound = new WeakSet<MapLibreMap>();

const FT_TO_M = 0.3048;
const STATIC_MODEL: Partial<Record<LiveLayer, GaModelKind>> = {
  transit: 'bus', micromobility: 'scooter', stations: 'weather', streamgauges: 'gauge', signals: 'signal',
  police: 'police', firestations: 'firestation', sirens: 'siren', speedcams: 'speedcam', alpr: 'alpr', gdotcams: 'speedcam',
};
function modelFor(layer: LiveLayer, m: LiveMarker): GaDeckItem['model'] {
  if (layer === 'aircraft') {
    const { kind, scale } = airframeModel(m.props.type, m.props.category);
    const mslM = aircraftMslM(m);
    const livery = fgLivery(String(kind).replace(/^fg-/, ''), m.label)?.code;
    return { kind, livery, scale, elevM: m.props.onGround || mslM === null ? 0 : Math.max(0, mslM), msl: true, always: true };
  }
  if (layer === 'towers') {
    const h = Number(m.props.heightM);
    return { kind: 'tower', scale: [1, 1, Number.isFinite(h) && h > 0 ? Math.min(10, Math.max(0.2, h / 60)) : 1], trueHeight: true };
  }
  const kind = STATIC_MODEL[layer];
  return kind ? { kind } : undefined;
}

function sourceLink(layer: LiveLayer, m: LiveMarker): { href: string; text: string } {
  if (layer === 'policetech') return m.props.sourceLink ? { href: String(m.props.sourceLink), text: 'Atlas source document ↗' } : { href: 'https://atlasofsurveillance.org/', text: 'Atlas of Surveillance ↗' };
  if (layer === 'policereports') return m.props.agency === 'Doraville Police Department' ? { href: 'https://services5.arcgis.com/HPK9d3vzjakSFUjJ/arcgis/rest/services/Daily_Incidents_WFL1/FeatureServer/0', text: 'Doraville PD ArcGIS layer ↗' } : { href: 'https://opendata.atlantapd.org/', text: 'Atlanta PD open data ↗' };
  if (m.props.osm) return { href: `https://www.openstreetmap.org/${m.props.osm}`, text: 'OpenStreetMap ↗' };
  if (layer === 'tfr' && m.props.notam) return { href: `https://tfr.faa.gov/tfr3/?page=detail_${String(m.props.notam).replace('/', '_')}`, text: 'FAA TFR page ↗' };
  if (layer === 'streamgauges') return { href: `https://waterdata.usgs.gov/monitoring-location/${encodeURIComponent(String(m.props.site))}/`, text: 'USGS site page ↗' };
  if (layer === 'stations') return { href: `https://mesonet.agron.iastate.edu/sites/site.php?station=${encodeURIComponent(String(m.props.station))}&network=${encodeURIComponent(String(m.props.network))}`, text: 'IEM station page ↗' };
  if (layer === 'pireps') return { href: 'https://aviationweather.gov/gfa/#pirep', text: 'NOAA AWC PIREP map ↗' };
  if (layer === 'quakes' && m.props.url) return { href: String(m.props.url), text: 'USGS event page ↗' };
  if (layer === 'gdotcams') return { href: 'https://511ga.org/cctv', text: '511GA cameras ↗' };
  if (layer === 'webcams') return m.props.videoUrl ? { href: String(m.props.videoUrl), text: "Open the owner's live player ↗" } : { href: 'https://services1.arcgis.com/2iUE8l8JKrP2tygQ/arcgis/rest/services/Coastal_GA_WebCams/FeatureServer/0', text: 'GEMA webcam layer ↗' };
  if (layer === 'augusta911') return m.props.postUrl ? { href: String(m.props.postUrl), text: 'Augusta E911 post ↗' } : { href: 'https://www.augustaga.gov/66/E911-Emergency-Services', text: 'Augusta E911 ↗' };
  if (layer === 'athens911') return { href: 'https://services2.arcgis.com/xSEULKvB31odt3XQ/arcgis/rest/services/Incidents_accpd_Public/FeatureServer/0', text: 'ACCPD public ArcGIS layer ↗' };
  if (layer === 'aircraft') return { href: `https://adsb.lol/?lat=${m.lat}&lon=${m.lon}&zoom=11`, text: 'Open area in adsb.lol ↗' };
  if (layer === 'vessels') return { href: 'https://aisstream.io/', text: 'aisstream.io ↗' };
  if (layer === 'transit') return m.props.agency === 'MARTA' ? { href: 'https://itsmarta.com/', text: 'MARTA ↗' } : { href: 'https://mobilitydatabase.org/', text: 'Mobility Database feed catalogue ↗' };
  return { href: 'https://github.com/MobilityData/gbfs', text: 'GBFS specification ↗' };
}

const CAMERA_REFRESH_MS = 60_000;
/** Cameras in view are checked from this zoom (about 2 mi across a phone screen). */
const CAMERA_VERIFY_MIN_ZOOM = 13;
const CAMERA_VERIFY_MAX = 40;
const CAMERA_VERIFY_PARALLEL = 6;
const CAMERA_STATUS_TTL_MS = 5 * 60_000;
const cameraStatus = new Map<string, { state: CameraState; at: number }>();
const cameraState = (m: LiveMarker): CameraState | null => (typeof m.props.imageUrl === 'string' ? cameraStatus.get(m.props.imageUrl)?.state ?? null : 'offline');

/** Asks /api/ga-camera for a fresh 511GA picture; it answers with the image only when it is a real frame, not a "no live feed" placeholder. */
export async function checkCamera(url: string): Promise<{ state: CameraState; blob: Blob | null }> {
  let state: CameraState = 'offline';
  let blob: Blob | null = null;
  try {
    const view = url.split('/').pop() ?? '';
    const r = await fetch(`/api/ga-camera?view=${encodeURIComponent(view)}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (r.ok && r.headers.get('x-camera-state') === 'live') {
      state = 'live';
      blob = await r.blob();
    }
  } catch {
    state = 'offline';
  }
  cameraStatus.set(url, { state, at: Date.now() });
  return { state, blob };
}

const PLAYER_CSS = 'display:block;width:100%;aspect-ratio:16/9;border:0;background:#000;margin:4px 0';

/** Embeds a camera owner's live player above the popup rows; returns a cleanup that stops the stream. */
function webcamPlayer(el: HTMLElement, url: string, kind: 'iframe' | 'hls', label: string): () => void {
  const stamp = document.createElement('div');
  stamp.style.cssText = 'font:10px ui-monospace,monospace;color:#475569';
  let stop = () => {};
  if (kind === 'iframe') {
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.title = `Live webcam ${label}`;
    frame.allow = 'autoplay; fullscreen; picture-in-picture';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'no-referrer-when-downgrade';
    frame.style.cssText = PLAYER_CSS;
    stamp.textContent = "LIVE VIDEO · owner's player; if it shows an offline notice, the owner has paused the camera";
    el.insertBefore(frame, el.children[1] ?? null);
    stop = () => frame.remove();
  } else {
    const video = document.createElement('video');
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.controls = true;
    video.style.cssText = PLAYER_CSS;
    stamp.textContent = 'connecting to live stream…';
    let hls: { destroy: () => void } | null = null;
    let open = true;
    video.addEventListener('playing', () => { stamp.textContent = `LIVE VIDEO · ${video.videoWidth}×${video.videoHeight} · playing since ${new Date().toLocaleTimeString()}`; stamp.style.color = '#15803d'; });
    video.addEventListener('error', () => { stamp.textContent = 'stream unavailable right now'; stamp.style.color = '#b91c1c'; });
    if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = url;
    else void import('hls.js').then(({ default: Hls }) => {
      if (!open) return;
      if (!Hls.isSupported()) { stamp.textContent = 'this browser cannot play HLS video; use the link below'; return; }
      const h = new Hls({ maxBufferLength: 10, startLevel: -1 });
      h.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) { stamp.textContent = `stream unavailable right now (${d.details})`; stamp.style.color = '#b91c1c'; } });
      h.loadSource(url);
      h.attachMedia(video);
      hls = h;
    });
    el.insertBefore(video, el.children[1] ?? null);
    stop = () => { open = false; hls?.destroy(); video.removeAttribute('src'); video.load(); };
  }
  el.insertBefore(stamp, el.children[2] ?? null);
  return stop;
}

/** Aircraft the camera is riding with, by strobe key; cleared by any user drag, zoom or rotate. */
const following = new WeakMap<MapLibreMap, string>();

const followPanels = new WeakMap<MapLibreMap, HTMLElement>();
const followUnsub = new WeakMap<MapLibreMap, () => void>();

function stopFollowing(map: MapLibreMap): void {
  followPanels.get(map)?.remove();
  followPanels.delete(map);
  followUnsub.get(map)?.();
  followUnsub.delete(map);
  if (!following.delete(map)) return;
  map.setCenterClampedToGround(true);
}

/** Details of an airborne aircraft in a corner panel (a map popup would sit at its ground point, far below the model). */
function showAircraftPanel(map: MapLibreMap, m: LiveMarker, details: HTMLElement): void {
  stopFollowing(map);
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;left:8px;bottom:8px;z-index:5;max-width:min(300px,80vw);max-height:38%;overflow:auto;background:#fff;color:#0f172a;border-radius:6px;padding:8px 10px;box-shadow:0 2px 10px rgba(0,0,0,.4)';
  const close = document.createElement('button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Stop following');
  close.textContent = '×';
  close.style.cssText = 'float:right;border:0;background:none;font:16px sans-serif;cursor:pointer;color:#334155';
  close.onclick = () => stopFollowing(map);
  panel.append(close, details);
  map.getContainer().appendChild(panel);
  followPanels.set(map, panel);
}

function popupFor(layer: LiveLayer, onCameraChecked?: () => void) {
  return (map: MapLibreMap, lngLat: LngLat, props: Record<string, unknown>) => {
    const m = props.marker as LiveMarker;
    const link = sourceLink(layer, m);
    const rows = SPECS[layer].dateOnly ? SPECS[layer].rows(m.props) : [...SPECS[layer].rows(m.props), ['Reported', m.observedAt ? new Date(m.observedAt).toLocaleString() : ''] as [string, string]];
    const el = box(SPECS[layer].title(m), rows, link.href, link.text);
    const popup = new Popup({ closeButton: true, maxWidth: layer === 'gdotcams' || layer === 'webcams' ? 'min(480px, 94vw)' : 'min(300px, 90vw)' }).setLngLat(lngLat);
    if (layer === 'webcams' && typeof m.props.videoUrl === 'string') {
      const stop = webcamPlayer(el, m.props.videoUrl, m.props.player === 'hls' ? 'hls' : 'iframe', m.label);
      popup.on('close', stop);
    }
    if (layer === 'gdotcams' && typeof m.props.imageUrl === 'string') {
      const src = m.props.imageUrl;
      const img = document.createElement('img');
      const stamp = document.createElement('div');
      img.alt = `GDOT camera ${m.label}`;
      img.style.cssText = 'display:none;width:100%;aspect-ratio:16/9;object-fit:contain;background:#0f172a;margin:4px 0';
      stamp.style.cssText = 'font:10px ui-monospace,monospace;color:#475569';
      stamp.textContent = 'checking camera…';
      let objectUrl = '';
      let open = true;
      const refresh = async () => {
        const { blob } = await checkCamera(src);
        if (!open) return;
        onCameraChecked?.();
        const t = new Date().toLocaleTimeString();
        if (blob) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = URL.createObjectURL(blob);
          img.src = objectUrl;
          img.style.display = 'block';
          stamp.textContent = `LIVE CAMERA · real 511GA camera picture, not a placeholder · checked ${t} · rechecked every 60 s`;
          stamp.style.color = '#15803d';
        } else {
          img.style.display = 'none';
          stamp.textContent = `NO LIVE PICTURE at ${t}: 511GA is serving its "stream not available" image for this camera · rechecking every 60 s`;
          stamp.style.color = '#b91c1c';
        }
      };
      void refresh();
      const timer = window.setInterval(() => void refresh(), CAMERA_REFRESH_MS);
      popup.on('close', () => {
        open = false;
        window.clearInterval(timer);
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
      el.insertBefore(stamp, el.children[1] ?? null);
      el.insertBefore(img, stamp);
    }
    if (layer === 'aircraft' && (modelFor(layer, m)?.elevM ?? 0) > 0) {
      showAircraftPanel(map, m, el);
      return;
    }
    popup.setDOMContent(el).addTo(map);
  };
}

/** ADS-B fix for the EKF, or null for ground traffic / fixes without speed, track or time. */
export function aircraftMeasurement(m: LiveMarker): EkfMeasurement | null {
  const gs = Number(m.props.gsKt);
  const track = Number(m.props.track);
  const t = m.observedAt ? Date.parse(m.observedAt) : NaN;
  if (m.props.onGround || m.props.gsKt === null || m.props.track === null || !Number.isFinite(gs) || !Number.isFinite(track) || !Number.isFinite(t)) return null;
  const h = (track * Math.PI) / 180;
  return { id: strobeKey('aircraft', m), t, lon: m.lon, lat: m.lat, speedMs: gs * KT_TO_MS, headingRad: Math.atan2(Math.sin(h), Math.cos(h)) };
}

function aircraftCoord(m: LiveMarker, now: number): LngLat {
  const gs = Number(m.props.gsKt);
  const track = Number(m.props.track);
  if (m.props.onGround || !m.observedAt || !Number.isFinite(gs) || !Number.isFinite(track) || m.props.gsKt === null || m.props.track === null) return [m.lon, m.lat];
  const dt = Math.min(DEAD_RECKON_MAX_S, Math.max(0, (now - Date.parse(m.observedAt)) / 1000));
  return offset([m.lon, m.lat], ((90 - track) * Math.PI) / 180, gs * KT_TO_MS * dt);
}

/** Public markers inside the GA wall: ADS-B aircraft, transit buses, parked shared scooters, weather/hydro stations, USGS gauges and earthquakes, FAA TFRs, Augusta E911 and Athens-Clarke PD calls for service, GDOT 511GA traffic cameras, and OSM-mapped public-safety infrastructure (idempotent). */
export function addGaLiveMarkerLayers(map: MapLibreMap): void {
  if (bound.has(map)) return;
  bound.add(map);
  const wallP = loadGaWallRing().catch(() => [] as LngLat[]);
  const current: Partial<Record<LiveLayer, LiveMarker[]>> = {};
  const firstSeen: Partial<Record<LiveLayer, Map<string, number>>> = {};
  const predictor = createAircraftPredictor(() => current.aircraft && render('aircraft'));
  const unregisterSnapshot = registerAircraftSnapshot(map, () => {
    const now = Date.now();
    return (current.aircraft ?? []).map((m) => predictor.get(strobeKey('aircraft', m)) ?? aircraftCoord(m, now));
  });

  const render = (layer: LiveLayer) => {
    const spec = SPECS[layer];
    const ms = current[layer] ?? [];
    const now = Date.now();
    const fill = hexToRgba(spec.color, 235);
    const fillOf = spec.colorOf;
    const stroke = hexToRgba(spec.stroke);
    const crimeStrobe: [RGBA, RGBA] = [hexToRgba(CRIME_STROBE_RED), hexToRgba(CRIME_STROBE_BLUE)];
    const towerStrobe: [RGBA, RGBA] = [hexToRgba(TOWER_STROBE[0]), hexToRgba(TOWER_STROBE[1])];
    const items: GaDeckItem[] = ms.map((m) => {
      const cam = layer === 'gdotcams' ? cameraState(m) : 'live';
      return {
      coord: layer === 'aircraft' ? (predictor.get(strobeKey('aircraft', m)) ?? aircraftCoord(m, now)) : [m.lon, m.lat],
      radiusPx: spec.radiusPx,
      ...toIcon(spec.icon(m)),
      iconPx: spec.iconPx,
      label: spec.tag?.(m) || undefined,
      model: modelFor(layer, m),
      fill: cam === 'offline' || (layer === 'micromobility' && m.props.disabled) ? hexToRgba('#64748b', 200) : cam === null ? hexToRgba('#f59e0b', 220) : layer === 'aircraft' && m.props.emergency ? hexToRgba('#ef4444') : fillOf ? hexToRgba(fillOf(m), 235) : fill,
      stroke,
      strokePx: layer === 'micromobility' ? 0.5 : 1,
      pulse: layer === 'celltowers' || (layer === 'opencellid' && opencellidRecent(m, now)) || (layer === 'aircraft' && !!m.props.emergency) || (layer === 'tfr' && tfrState(m.props, now) === 'active') || now - (firstSeen[layer]?.get(strobeKey(layer, m)) ?? 0) < STROBE_MS,
      strobeColors: CRIME_TRIANGLE_LAYERS.has(layer) ? crimeStrobe : layer === 'towers' ? towerStrobe : undefined,
      props: { marker: m },
      };
    });
    setGaDeckGroup(map, layer, { z: spec.z, labelMinZoom: spec.labelMinZoom, items, onClick: popupFor(layer, layer === 'gdotcams' ? camerasChanged : undefined) });
    const ride = layer === 'aircraft' ? following.get(map) : undefined;
    if (ride && !map.isMoving()) {
      const it = items.find((x) => strobeKey('aircraft', (x.props as { marker: LiveMarker }).marker) === ride);
      if (!it || !it.model?.elevM) stopFollowing(map);
      else {
        const [lng, lat, z] = gaModelPosition(map, it);
        map.jumpTo({ center: [lng, lat], elevation: z });
      }
    }
    if (layer === 'police' || layer === 'firestations') setGaBuildingFlags(map, [
        ...(current.police ?? []).map((x) => ({ coord: [x.lon, x.lat] as [number, number], roofM: 7.3 })),
        ...(current.firestations ?? []).map((x) => ({ coord: [x.lon, x.lat] as [number, number], roofM: 14 })),
      ]);
  };

  const reports: Partial<Record<LiveLayer, () => void>> = {};
  const liveCounts: Partial<Record<LiveLayer, number | null>> = {};
  const liveLoadedAt: Partial<Record<LiveLayer, string>> = {};
  const reportCeiling = (layer: LiveLayer) => {
    if (!LIVE_FEED_LAYERS.includes(layer)) return;
    const c = liveCeiling(liveCounts);
    const times = c.parts.map((p) => liveLoadedAt[p.layer]).filter((t): t is string => !!t).sort();
    reportGaFeed(map, {
      id: 'live-ceiling',
      label: `Live points on map (ceiling ${c.ceiling.toLocaleString('en-US')})`,
      color: '#22d3ee',
      count: c.parts.length ? c.total : null,
      detail: `${c.pct}% of the ${c.ceiling.toLocaleString('en-US')} ceiling, sum of ${c.parts.length} public feeds that refresh while the map is open${c.missing.length ? ` · not counted (loading or unavailable): ${c.missing.map((l) => SPECS[l].label).join(', ')}` : ''} · fixed OSM and Atlas of Surveillance layers not counted · every point is shown; none are dropped to fit the ceiling`,
      updatedAt: times[0] ?? null,
      sourceUrl: '/api/ga-live-markers?layer=aircraft',
      error: c.parts.length ? null : 'no live feed has loaded yet',
      swatches: c.parts.map((p) => ({ label: SPECS[p.layer].label, color: SPECS[p.layer].color, count: p.count })),
    });
  };
  const camerasChanged = () => {
    render('gdotcams');
    reports.gdotcams?.();
  };
  let verifying = false;
  /** Checks the cameras in view (nearest the centre first) once zoomed in, so each is colored by whether 511GA has a real picture for it. */
  const verifyCamerasInView = async () => {
    if (verifying || map.getZoom() < CAMERA_VERIFY_MIN_ZOOM) return;
    const b = map.getBounds();
    const c = map.getCenter();
    const now = Date.now();
    const todo = (current.gdotcams ?? [])
      .filter((m) => typeof m.props.imageUrl === 'string' && b.contains([m.lon, m.lat]) && now - (cameraStatus.get(String(m.props.imageUrl))?.at ?? 0) > CAMERA_STATUS_TTL_MS)
      .sort((a, d) => Math.hypot(a.lon - c.lng, a.lat - c.lat) - Math.hypot(d.lon - c.lng, d.lat - c.lat))
      .slice(0, CAMERA_VERIFY_MAX);
    if (!todo.length) return;
    verifying = true;
    try {
      const queue = [...todo];
      let done = 0;
      await Promise.all(Array.from({ length: CAMERA_VERIFY_PARALLEL }, async () => {
        for (let m = queue.shift(); m; m = queue.shift()) {
          await checkCamera(String(m.props.imageUrl));
          if (++done % CAMERA_VERIFY_PARALLEL === 0) camerasChanged();
        }
      }));
    } finally {
      verifying = false;
      camerasChanged();
    }
  };
  /** Touch devices load the dense static layers for the view only (see view-window.ts); `windows` holds each layer's loaded window. */
  const windowed = new Set<LiveLayer>(isTouchDevice() ? VIEW_WINDOW_LAYERS : []);
  const windows = new Map<LiveLayer, Bbox>();
  const loadGen: Partial<Record<LiveLayer, number>> = {};
  const refreshWindows = () => {
    const z = map.getZoom();
    for (const l of windowed) {
      const w = windows.get(l);
      if (z < VIEW_WINDOW_MIN_ZOOM ? !!current[l]?.length || w : !w || !covers(w, viewBox(map))) void load(l);
    }
  };
  const onMoveEnd = () => {
    void verifyCamerasInView();
    refreshWindows();
  };
  map.on('moveend', onMoveEnd);

  const load = async (layer: LiveLayer) => {
    const spec = SPECS[layer];
    const gen = (loadGen[layer] = (loadGen[layer] ?? 0) + 1);
    let win: Bbox | null = null;
    if (windowed.has(layer)) {
      if (map.getZoom() < VIEW_WINDOW_MIN_ZOOM) {
        current[layer] = [];
        windows.delete(layer);
        render(layer);
        reportGaFeed(map, {
          id: layer, label: spec.label, color: spec.color, count: 0, updatedAt: null, sourceUrl: '',
          detail: `phone memory budget: loads the area in view from zoom ${VIEW_WINDOW_MIN_ZOOM} (up to ${VIEW_WINDOW_MAX_MARKERS.toLocaleString('en-US')}, nearest the centre first)`,
        });
        return;
      }
      win = viewWindow(viewBox(map));
    }
    try {
      const url = `/api/ga-live-markers?layer=${layer}${win ? `&bbox=${bboxParam(win)}&limit=${VIEW_WINDOW_MAX_MARKERS}` : ''}`;
      const [r, wall] = await Promise.all([fetch(url), wallP]);
      const d = (await r.json()) as Payload;
      if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
      if (gen !== loadGen[layer]) return;
      if (win) windows.set(layer, win);
      const fresh = (d.markers ?? []).filter((m) => !wall.length || insideRing(wall, [m.lon, m.lat]));
      const ms = layer === 'vessels' ? mergeVessels(current.vessels ?? [], fresh) : fresh;
      current[layer] = ms;
      firstSeen[layer] = strobeSince(layer, ms, firstSeen[layer], Date.now());
      if (layer === 'aircraft') {
        predictor.ingest(ms.map(aircraftMeasurement).filter((x): x is EkfMeasurement => !!x));
        predictor.predict(Date.now());
      }
      render(layer);
      const failed = (d.feeds ?? []).filter((f) => f.error);
      const unplaced = (d.feeds ?? []).reduce((a, f) => a + (f.unplaced ?? 0), 0);
      const newest = ms.reduce<string | null>((a, m) => (m.observedAt && (!a || m.observedAt > a) ? m.observedAt : a), null);
      reports[layer] = () => reportGaFeed(map, {
        id: layer, label: spec.label, color: spec.color, count: ms.length,
        detail: `${spec.detail(ms)}${unplaced ? ` · ${unplaced} not placed (no map location)` : ''}${win && typeof d.total === 'number' ? ` · phone memory budget: ${ms.length.toLocaleString('en-US')} nearest the view of ${d.total.toLocaleString('en-US')} statewide` : ''} · refresh ${Math.round(spec.refreshMs / 1000)} s`,
        updatedAt: newest ?? d.generatedAt ?? null,
        sourceUrl: d.sourceUrl ?? '',
        error: failed.length ? `unavailable: ${failed.map((f) => `${f.id} (${f.error})`).join(', ')}` : null,
      });
      reports[layer]();
      liveCounts[layer] = ms.length;
      liveLoadedAt[layer] = d.generatedAt ?? new Date().toISOString();
      reportCeiling(layer);
      if (layer === 'gdotcams') void verifyCamerasInView();
      if (layer === 'aircraft') {
        const adsb = ms.filter((m) => typeof m.props.gpsNacp === 'number');
        reportGaFeed(map, {
          id: 'gps-integrity', label: 'ADS-B GPS accuracy (NACp ≤ 7)', color: '#f43f5e', count: adsb.filter(lowGps).length,
          detail: `of ${adsb.length} ADS-B aircraft reporting accuracy · low values can mean GPS interference or older avionics`,
          updatedAt: newest ?? d.generatedAt ?? null,
          sourceUrl: d.sourceUrl ?? '',
        });
      }
    } catch (err) {
      reportGaFeed(map, { id: layer, label: spec.label, color: spec.color, count: null, updatedAt: null, sourceUrl: '', error: String(err) });
      liveCounts[layer] = null;
      reportCeiling(layer);
    }
  };

  const layers = Object.keys(SPECS) as LiveLayer[];
  layers.forEach((l) => void load(l));
  const tickAircraft = () => current.aircraft && !predictor.predict(Date.now()) && render('aircraft');
  let frame = 0;
  const onFrame = () => {
    tickAircraft();
    frame = requestAnimationFrame(onFrame);
  };
  if (AIRCRAFT_FRAME_SYNC) frame = requestAnimationFrame(onFrame);
  const timers = [
    ...layers.map((l) => setInterval(() => void load(l), SPECS[l].refreshMs)),
    ...(AIRCRAFT_FRAME_SYNC ? [] : [setInterval(tickAircraft, TICK_MS)]),
    setInterval(() => layers.forEach((l) => current[l] && hasActiveStrobe(firstSeen[l], Date.now(), STROBE_RECHECK_MS) && render(l)), STROBE_RECHECK_MS),
  ];
  map.once('remove', () => {
    timers.forEach(clearInterval);
    cancelAnimationFrame(frame);
    predictor.dispose();
    unregisterSnapshot();
    map.off('moveend', onMoveEnd);
    bound.delete(map);
  });
}
