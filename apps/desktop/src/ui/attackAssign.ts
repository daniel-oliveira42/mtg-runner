/**
 * Who each attacker is attacking. At a table of four the declaration is a set
 * of PAIRS — creature and defending player (CR 508.1a) — not a set of
 * creatures (ADR-023). The board gesture mirrors blockers (ADR-020): drag or
 * arm-then-click onto a player bar / planeswalker; legality stays engine-side
 * via `candidates[].defenders` and the pending planeswalker list.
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

/** What a pointer is over during declare-attackers: your creature, a seat bar, or a PW. */
export type AttackPointerTarget =
  | { kind: 'attacker'; objectId: ObjectId }
  | { kind: 'player'; seat: Seat }
  | { kind: 'planeswalker'; objectId: ObjectId };

export type AttackTarget =
  | { kind: 'player'; seat: Seat }
  | { kind: 'planeswalker'; objectId: ObjectId; controller: Seat };

export type AttackGesture =
  | { kind: 'assign'; attacker: ObjectId; target: AttackTarget }
  | { kind: 'unassign'; attacker: ObjectId }
  | { kind: 'arm'; attacker: ObjectId }
  | { kind: 'unarm' }
  | { kind: 'noop' };

export function isLegalAttack(
  canAttack: ReadonlyMap<ObjectId, Seat[]>,
  planeswalkers: ReadonlyMap<ObjectId, Seat>,
  attacker: ObjectId,
  target: AttackTarget,
): boolean {
  const defenders = canAttack.get(attacker);
  if (!defenders) return false;
  if (target.kind === 'player') return defenders.includes(target.seat);
  const controller = planeswalkers.get(target.objectId);
  if (controller === undefined || controller !== target.controller) return false;
  return defenders.includes(controller);
}

function asAttackTarget(
  hit: AttackPointerTarget,
  planeswalkers: ReadonlyMap<ObjectId, Seat>,
): AttackTarget | null {
  if (hit.kind === 'player') return { kind: 'player', seat: hit.seat };
  if (hit.kind === 'planeswalker') {
    const controller = planeswalkers.get(hit.objectId);
    if (controller === undefined) return null;
    return { kind: 'planeswalker', objectId: hit.objectId, controller };
  }
  return null;
}

/**
 * Maps a pointer gesture onto assign / unassign / arm — same reading the
 * overlay and the unit tests share (mirrors `resolveBlockGesture`).
 */
export function resolveAttackGesture(input: {
  start: AttackPointerTarget;
  over: AttackPointerTarget | null;
  dragged: boolean;
  armed: ObjectId | null;
  assignments: ReadonlyMap<ObjectId, Seat>;
  canAttack: ReadonlyMap<ObjectId, Seat[]>;
  planeswalkers: ReadonlyMap<ObjectId, Seat>;
}): AttackGesture {
  const { start, over, dragged, armed, assignments, canAttack, planeswalkers } = input;

  // Click (or release) on a defender while a creature is armed.
  if (start.kind !== 'attacker' && !dragged) {
    if (armed === null) return { kind: 'noop' };
    const target = asAttackTarget(start, planeswalkers);
    if (target && isLegalAttack(canAttack, planeswalkers, armed, target)) {
      return { kind: 'assign', attacker: armed, target };
    }
    return { kind: 'noop' };
  }

  if (start.kind !== 'attacker') return { kind: 'noop' };
  const attacker = start.objectId;
  if (!canAttack.has(attacker)) return { kind: 'noop' };

  if (over !== null && over.kind !== 'attacker') {
    const target = asAttackTarget(over, planeswalkers);
    if (target && isLegalAttack(canAttack, planeswalkers, attacker, target)) {
      return { kind: 'assign', attacker, target };
    }
  }

  if (dragged) {
    if (over === null || (over.kind === 'attacker' && over.objectId === attacker)) {
      if (assignments.has(attacker)) return { kind: 'unassign', attacker };
      return { kind: 'unarm' };
    }
    return { kind: 'noop' };
  }

  if (assignments.has(attacker)) return { kind: 'unassign', attacker };
  if (armed === attacker) return { kind: 'unarm' };
  return { kind: 'arm', attacker };
}
