import type { ObjectId } from '@mtg-runner/engine';

/**
 * Visual order of a hand. `order` is the last arrangement the player dragged
 * into; cards that left drop out, cards that arrived (a draw) append on the
 * right, in the engine's relative order. No saved order means the engine's.
 */
export function applyHandOrder(ids: readonly ObjectId[], order: readonly ObjectId[] | null): ObjectId[] {
  if (!order || order.length === 0) return [...ids];
  const present = new Set(ids);
  const kept = order.filter((id) => present.has(id));
  const known = new Set(kept);
  return [...kept, ...ids.filter((id) => !known.has(id))];
}

/**
 * `id` moves to the slot before the first other card whose center is to the
 * right of the pointer. Cards without a measured center stay put.
 */
export function reorderByPointer(
  order: readonly ObjectId[],
  id: ObjectId,
  x: number,
  centerOf: (id: ObjectId) => number | undefined,
): ObjectId[] {
  const rest = order.filter((other) => other !== id);
  let at = rest.length;
  for (let i = 0; i < rest.length; i++) {
    const center = centerOf(rest[i]!);
    if (center !== undefined && x < center) {
      at = i;
      break;
    }
  }
  const next = [...rest];
  next.splice(at, 0, id);
  return next;
}
