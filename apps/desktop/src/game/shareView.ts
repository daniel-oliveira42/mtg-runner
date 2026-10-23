import type { PlayerView } from '@mtg-runner/engine';

type Keyed = { objectId: unknown };
const keyed = (x: unknown): x is Keyed => typeof x === 'object' && x !== null && 'objectId' in x;

/**
 * Structural sharing between two views (plain JSON). Every part of `next` that
 * equals the same part of `prev` comes back as `prev`'s object, so React's
 * memo sees an untouched card as the same card. Arrays of objects with an
 * `objectId` (zones, battlefield) match by that id, not by position: a card
 * leaving the middle of a row does not make every card after it look new.
 */
function share(prev: unknown, next: unknown): unknown {
  if (prev === next) return next;
  if (prev === null || next === null || typeof prev !== 'object' || typeof next !== 'object') return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(prev)) return next;
    const byId = prev.length > 0 && prev.every(keyed) ? new Map(prev.map((p: Keyed) => [p.objectId, p])) : null;
    let same = prev.length === next.length;
    const out = next.map((n, i) => {
      const s = share(byId && keyed(n) ? byId.get(n.objectId) : prev[i], n);
      if (s !== prev[i]) same = false;
      return s;
    });
    return same ? prev : out;
  }
  if (Array.isArray(prev)) return next;
  const left = prev as Record<string, unknown>;
  const right = next as Record<string, unknown>;
  const keys = Object.keys(right);
  let same = keys.length === Object.keys(left).length;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const s = share(left[key], right[key]);
    if (s !== left[key] || !Object.prototype.hasOwnProperty.call(left, key)) same = false;
    out[key] = s;
  }
  return same ? prev : out;
}

/** `next` with every part that did not change taken from `prev`; `prev` itself when nothing changed. */
export function shareView(prev: PlayerView | null, next: PlayerView | null): PlayerView | null {
  if (!prev || !next) return next;
  return share(prev, next) as PlayerView;
}
