/** Public feed adapters into the canonical record. Each declares its vertical datum explicitly. */
import { eventId } from './pipeline';
import type { CanonicalFeature, FreshnessState } from './types';

export const USGS_QUAKES_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';

/** live within 15 min of the feed's own generated time, delayed after that; the feed never claims more than it states. */
export function freshnessOf(generatedMs: number | undefined, nowMs: number, liveWindowMin = 15): FreshnessState {
  if (!generatedMs || !Number.isFinite(generatedMs)) return 'unavailable';
  return nowMs - generatedMs <= liveWindowMin * 60_000 ? 'live' : 'delayed';
}

interface UsgsFeed { metadata?: { generated?: number }; features?: { id: string; properties: { time: number; mag: number | null; place: string | null; type: string }; geometry: { type: string; coordinates: number[] } | null }[] }

/**
 * USGS quakes: published as 2-D points. The feed's third coordinate is depth in km, which is not a height on any of the five
 * codelist datums, so it stays an attribute and the vertical code is 32767 (user-defined) rather than a guessed geoid.
 */
export function usgsQuakesToCanonical(feed: UsgsFeed, nowMs: number): CanonicalFeature[] {
  const freshness = freshnessOf(feed.metadata?.generated, nowMs);
  return (feed.features ?? []).map((f) => {
    const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : [];
    const [lon, lat, depthKm] = c;
    const t = f.properties?.time;
    const observedAt = Number.isFinite(t) ? new Date(t).toISOString() : '';
    return {
      eventId: eventId('usgs-quakes', String(f.id), observedAt),
      featureTypeDomain: 'Environmental' as const,
      nativeId: String(f.id),
      observedAt,
      // Malformed records keep an empty WKT so the NAS syntax gate quarantines them instead of the adapter dropping them.
      geometryWkt: Number.isFinite(lon) && Number.isFinite(lat) ? `POINT(${lon} ${lat})` : '',
      verticalDatumCode: 32767 as const,
      freshness,
      resourceContentOriginator: 'USGS Earthquake Hazards Program',
      attributes: { mag: f.properties?.mag ?? null, place: f.properties?.place ?? null, eventType: f.properties?.type ?? null, depthKm: depthKm ?? null },
    };
  });
}
