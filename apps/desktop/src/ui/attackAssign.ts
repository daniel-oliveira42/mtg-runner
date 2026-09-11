/**
 * Who each attacker is attacking. At a table of four the declaration is a set
 * of PAIRS — creature and defending player (CR 508.1a) — not a set of
 * creatures, so the prompt keeps `attacker → seat` and folds every click onto
 * it here (ADR-023).
 *
 * The engine still decides legality: `candidates[].defenders` is the enumerated
 * list and nothing in this file invents a seat that is not in it.
 */
import type { ObjectId, Seat } from '@mtg-runner/engine';

export interface AttackCandidate {
  objectId: ObjectId;
  defenders: Seat[];
}

/** Every player some candidate could attack, in the order the engine listed them. */
export function possibleDefenders(candidates: readonly AttackCandidate[]): Seat[] {
  return [...new Set(candidates.flatMap((c) => c.defenders))];
}

/**
 * Which player a newly picked attacker goes at. The focused one when that
 * creature may attack it, otherwise the first player it CAN attack — a
 * creature barred from the focused player (a Propaganda-style effect, or a
 * defender that already lost) should still be usable instead of silently
 * refusing the click.
 */
export function defenderFor(candidate: AttackCandidate, focus: Seat | null): Seat | null {
  if (focus !== null && candidate.defenders.includes(focus)) return focus;
  return candidate.defenders[0] ?? null;
}

/** Clicking a candidate: picks it (at `focus`), or unpicks it if it was already in. */
export function toggleAttacker(
  picked: ReadonlyMap<ObjectId, Seat>,
  candidates: readonly AttackCandidate[],
  objectId: ObjectId,
  focus: Seat | null,
): Map<ObjectId, Seat> {
  const next = new Map(picked);
  if (next.delete(objectId)) return next;

  const candidate = candidates.find((c) => c.objectId === objectId);
  if (!candidate) return next; // not attacking at all — the engine never offered it
  const defender = defenderFor(candidate, focus);
  if (defender === null) return next;
  next.set(objectId, defender);
  return next;
}

export function attackPairs(picked: ReadonlyMap<ObjectId, Seat>): { objectId: ObjectId; defender: Seat }[] {
  return [...picked].map(([objectId, defender]) => ({ objectId, defender }));
}
