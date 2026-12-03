import { ELEVATION_DATUMS, VERTICAL_DATUM_CODES } from '../../../../lib/ga-terrain/datum';
import { USGS_QUAKES_URL, usgsQuakesToCanonical } from '../../../../lib/gsip/adapters';
import { datumMixFraction, publish } from '../../../../lib/gsip/pipeline';
import type { FreshnessState, QuarantineReason } from '../../../../lib/gsip/types';

const FRESHNESS_STATES: FreshnessState[] = ['live', 'partial', 'delayed', 'simulated', 'unavailable', 'reconstructed_estimate'];

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Quarantine above this share of a feed blocks the feed's publication, per the profile's NEC gate. */
const QUARANTINE_BLOCK_RATE = 0.05;

export async function GET() {
  const retrievedAt = new Date();
  const feeds = [];
  try {
    const res = await fetch(USGS_QUAKES_URL, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'brain-lab-six.vercel.app public-data dashboard (contact: witternif2003@gmail.com)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const canonical = usgsQuakesToCanonical(await res.json(), retrievedAt.getTime());
    const { published, quarantined } = await publish(canonical, {
      adapter: 'usgs-quakes',
      feedUrl: USGS_QUAKES_URL,
      nec: { snapshot: null },
      necKey: (f) => `${f.featureTypeDomain}:${String(f.attributes.eventType)}`,
    });
    const reasons: Partial<Record<QuarantineReason, number>> = {};
    for (const q of quarantined) reasons[q.reason] = (reasons[q.reason] ?? 0) + 1;
    const rate = canonical.length ? quarantined.length / canonical.length : 0;
    const freshnessCounts = Object.fromEntries(FRESHNESS_STATES.map((k) => [k, published.filter((p) => p.freshness === k).length]));
    const ingestFreshness = Object.fromEntries(FRESHNESS_STATES.map((k) => [k, canonical.filter((c) => c.freshness === k).length]));
    const necUnresolved = reasons.NEC_UNRESOLVED ?? 0;
    const byDomain = [...new Set(canonical.map((c) => c.featureTypeDomain))].map((domain) => {
      const n = canonical.filter((c) => c.featureTypeDomain === domain).length;
      const ids = new Set(canonical.filter((c) => c.featureTypeDomain === domain).map((c) => c.eventId));
      const un = quarantined.filter((q) => q.reason === 'NEC_UNRESOLVED' && q.eventId && ids.has(q.eventId)).length;
      return { domain, ingested: n, necUnresolvedRate: n ? un / n : 0, blocked: n ? un / n > QUARANTINE_BLOCK_RATE : false };
    });
    feeds.push({
      adapter: 'usgs-quakes', feedUrl: USGS_QUAKES_URL, ingested: canonical.length, published: published.length,
      quarantined: quarantined.length, quarantineRate: rate, blocked: rate > QUARANTINE_BLOCK_RATE, reasons,
      freshness: canonical[0]?.freshness ?? 'unavailable', verticalDatumCode: 32767,
      freshnessCounts, ingestFreshness, necUnresolved, byDomain, datumMix: datumMixFraction(canonical),
    });
  } catch (e) {
    feeds.push({ adapter: 'usgs-quakes', feedUrl: USGS_QUAKES_URL, ingested: 0, published: 0, quarantined: 0, quarantineRate: 0, blocked: true, reasons: {}, freshness: 'unavailable', error: (e as Error).message });
  }
  return Response.json(
    {
      schemaVersion: 'gsip-nas/1.0',
      retrievedAt: retrievedAt.toISOString(),
      securityClassification: 'UNCLASSIFIED',
      necSnapshotVersion: null,
      necNote: 'No NEC snapshot is loaded: the authoritative NGA NEC codes are not openly published, so the bind stage fails closed and quarantines (NEC_UNRESOLVED) instead of inventing codes.',
      verticalDatumCodelist: VERTICAL_DATUM_CODES,
      quarantineBlockRate: QUARANTINE_BLOCK_RATE,
      topography: Object.values(ELEVATION_DATUMS),
      feeds,
    },
    { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=60' } },
  );
}
