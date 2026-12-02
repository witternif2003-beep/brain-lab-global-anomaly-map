/**
 * NEC (NSG Entity Catalog) resolution. Order: live registry lookup, then a version-stamped pinned snapshot, then fail closed.
 * No feature code is invented: NGA's authoritative NEC codes are not published openly, so with no snapshot present every feature
 * is quarantined as NEC_UNRESOLVED rather than published under a guessed code.
 */
import type { NecClass, ParentDictionary, Quarantine } from './types';

export interface NecSnapshot { version: string; sha256: string; classes: Record<string, NecClass> }

export interface NecResolver {
  /** Live NEC registry lookup; returns null when the registry answers but has no entry, throws when unreachable or unauthorised. */
  live?: (key: string) => Promise<NecClass | null>;
  snapshot?: NecSnapshot | null;
}

export interface NecResolution { class: NecClass; source: 'live' | 'snapshot'; snapshotVersion?: string }

export async function resolveNec(key: string, r: NecResolver): Promise<NecResolution | Quarantine> {
  if (r.live) {
    try {
      const hit = await r.live(key);
      if (hit) return { class: hit, source: 'live' };
    } catch (e) {
      const detail = { key, error: (e as Error).message };
      if (!r.snapshot) return { quarantined: true, reason: 'NEC_AUTH_FAILED', detail };
    }
  }
  const snap = r.snapshot?.classes?.[key];
  if (snap && r.snapshot) return { class: snap, source: 'snapshot', snapshotVersion: r.snapshot.version };
  return { quarantined: true, reason: 'NEC_UNRESOLVED', detail: { key, snapshot: r.snapshot?.version ?? null } };
}

/** Parent dictionaries the profile names; used only to label provenance of a resolved class, never to mint a code. */
export const PARENT_DICTIONARIES: readonly ParentDictionary[] = ['AIXM', 'S-57', 'DFDD', 'MIDB', 'NATO_AML'];
