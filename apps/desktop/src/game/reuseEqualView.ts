import type { PlayerView } from '@mtg-runner/engine';

/** Views contain only plain JSON values. Check every key, including timing and pending. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => sameValue(value, b[i]));
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameValue(left[key], right[key]));
}

/** Only used at drain: keep the painted view's identity when the final copy is identical. */
export function reuseEqualView(current: PlayerView | null, final: PlayerView | null): PlayerView | null {
  return sameValue(current, final) ? current : final;
}
