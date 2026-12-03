import { buildSpecTile } from '@/lib/road-specs/tile';
import { HPMS_SOURCES, SPEC_TILE_ZOOM } from '@/lib/road-specs/specs';

export const runtime = 'nodejs';

/** Side-street dimensions tile: OpenStreetMap geometry with FHWA HPMS lanes/lane width and MUTCD marking warrants. */
export async function GET(_req: Request, { params }: { params: Promise<{ z: string; x: string; y: string }> }) {
  const p = await params;
  const z = Number(p.z), x = Number(p.x), y = Number(String(p.y).replace(/\.pbf$/, ''));
  const n = 2 ** SPEC_TILE_ZOOM;
  if (z !== SPEC_TILE_ZOOM || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= n || y >= n) {
    return new Response('only z15 tiles', { status: 400 });
  }
  try {
    const { pbf, stats } = await buildSpecTile(x, y);
    return new Response(pbf as BodyInit, {
      headers: {
        'content-type': 'application/x-protobuf',
        'cache-control': stats.hpms === 'ok' && stats.hpmsYear === HPMS_SOURCES[0].year ? 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800' : 'public, max-age=60, s-maxage=300',
        'x-road-spec-source': `OpenStreetMap via OpenFreeMap; FHWA HPMS ${stats.hpmsYear ?? 'unavailable'} Georgia; MUTCD 11th Edition`,
        'x-road-spec-hpms': stats.hpms,
        'x-road-spec-hpms-year': String(stats.hpmsYear ?? ''),
        'x-road-spec-segments': String(stats.osmSegments),
        'x-road-spec-matched': String(stats.matchedSegments),
        'x-road-spec-hpms-sections': String(stats.hpmsSections),
      },
    });
  } catch (e) {
    return new Response(`road spec tile failed: ${(e as Error).message}`, { status: 502, headers: { 'cache-control': 'no-store' } });
  }
}
