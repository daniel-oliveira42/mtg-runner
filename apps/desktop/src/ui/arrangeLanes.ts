/**
 * Looking at the top of a library as lanes, one per destination the engine
 * offered (ADR-029): everything starts on top, a card moves to another lane's
 * end, and the order inside a lane is the order it goes in. In the engine
 * (library.ts `finishArrange`) the first card of the "top" list becomes the
 * very top and the first of the "bottom" list sits above the rest of the
 * bottom — in both lanes, the one further left ends up higher.
 */
import type { ArrangeDestination, ObjectId } from '@mtg-runner/engine';

export type Lanes = Partial<Record<ArrangeDestination, ObjectId[]>>;

/** lanes whose order the engine keeps (the others leave the library) */
export const ORDERED: readonly ArrangeDestination[] = ['top', 'bottom'];

function home(destinations: readonly ArrangeDestination[]): ArrangeDestination {
  return destinations.includes('top') ? 'top' : destinations[0]!;
}

export function initialLanes(cards: readonly ObjectId[], destinations: readonly ArrangeDestination[]): Lanes {
  const lanes: Lanes = Object.fromEntries(destinations.map((d) => [d, []]));
  lanes[home(destinations)] = [...cards];
  return lanes;
}

/**
 * The same look re-asked under a new decision id keeps what was arranged so
 * far: ids no longer offered drop out, new ones join the home lane.
 */
export function reconcile(lanes: Lanes, cards: readonly ObjectId[], destinations: readonly ArrangeDestination[]): Lanes {
  const offered = new Set(cards);
  const next: Lanes = Object.fromEntries(destinations.map((d) => [d, (lanes[d] ?? []).filter((id) => offered.has(id))]));
  const placed = new Set(Object.values(next).flat());
  const missing = cards.filter((id) => !placed.has(id));
  if (missing.length) next[home(destinations)] = [...(next[home(destinations)] ?? []), ...missing];
  return next;
}

export function laneOf(lanes: Lanes, id: ObjectId): ArrangeDestination | null {
  for (const [d, ids] of Object.entries(lanes) as [ArrangeDestination, ObjectId[]][]) if (ids.includes(id)) return d;
  return null;
}

/** sends a card to the end of another lane */
export function moveTo(lanes: Lanes, id: ObjectId, to: ArrangeDestination): Lanes {
  const next: Lanes = {};
  for (const [d, ids] of Object.entries(lanes) as [ArrangeDestination, ObjectId[]][]) next[d] = ids.filter((x) => x !== id);
  next[to] = [...(next[to] ?? []), id];
  return next;
}

/** one step left (-1, higher) or right (+1, lower) inside its lane */
export function nudge(lanes: Lanes, id: ObjectId, delta: -1 | 1): Lanes {
  const d = laneOf(lanes, id);
  if (!d) return lanes;
  const ids = [...lanes[d]!];
  const i = ids.indexOf(id);
  const j = i + delta;
  if (j < 0 || j >= ids.length) return lanes;
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  return { ...lanes, [d]: ids };
}

export function placements(lanes: Lanes, destinations: readonly ArrangeDestination[]): { objectId: ObjectId; to: ArrangeDestination }[] {
  return destinations.flatMap((to) => (lanes[to] ?? []).map((objectId) => ({ objectId, to })));
}
