/**
 * Costs that aren't mana (ADR-030): sacrificing other permanents, paying life,
 * discarding. Picked by the payer as the cost is paid (CR 601.2h/602.2h) —
 * automatically when there is exactly one way, through `chooseObjects`
 * otherwise — and always checked up front, so an option is only offered when
 * it can actually be paid.
 */
import type { GameState } from './state';
import type { Cost, Selector } from './effects';
import type { ObjectId, Seat } from './ids';
import { matchesSelector } from './characteristics';

/** The non-mana parts of a cost that need choices or life. */
export type ExtraCost = Pick<Cost, 'sacrifice' | 'life' | 'discard' | 'tapOther'>;

export interface CostPicks {
  sacrifice?: ObjectId[];
  discard?: ObjectId[];
  /** permanents tapped to pay (ADR-041) */
  tap?: ObjectId[];
}

/** Untapped other permanents the payer controls that could be tapped for the cost (ADR-041). */
export function tapCandidates(state: GameState, seat: Seat, what: Selector, self: ObjectId | null): ObjectId[] {
  return state.battlefield.filter((id) => {
    const o = state.objects[id];
    return !!o && o.controller === seat && !o.tapped && id !== self && matchesSelector(state, id, { ...what, zone: 'battlefield' }, seat, self);
  });
}

export function sacrificeCandidates(state: GameState, seat: Seat, what: Selector, self: ObjectId | null): ObjectId[] {
  return state.battlefield.filter((id) => state.objects[id]?.controller === seat && matchesSelector(state, id, { ...what, zone: 'battlefield' }, seat, self));
}

/** Cards in hand that could be discarded to pay — never the spell being cast itself. */
export function discardCandidates(state: GameState, seat: Seat, casting: ObjectId | null): ObjectId[] {
  return state.zones[seat]!.hand.filter((id) => id !== casting);
}

export function canPayExtra(state: GameState, seat: Seat, cost: ExtraCost, self: ObjectId | null, casting: ObjectId | null): boolean {
  if (cost.life !== undefined && state.players[seat]!.life < cost.life) return false;
  if (cost.sacrifice && sacrificeCandidates(state, seat, cost.sacrifice.what, self).length < cost.sacrifice.count) return false;
  if (cost.discard && discardCandidates(state, seat, casting).length < cost.discard) return false;
  if (cost.tapOther && tapCandidates(state, seat, cost.tapOther.what, self).length < cost.tapOther.count) return false;
  return true;
}

export type PickStep =
  | { done: CostPicks }
  | { ask: { purpose: 'sacrifice' | 'discard' | 'tap'; candidates: ObjectId[]; count: number } };

/**
 * Fills in the picks the payer hasn't made yet, asking only when there's a
 * real choice; validates the ones already made.
 */
export function nextPick(state: GameState, seat: Seat, cost: ExtraCost, picks: CostPicks, self: ObjectId | null, casting: ObjectId | null): PickStep {
  const out: CostPicks = { ...picks };
  const parts: { purpose: 'sacrifice' | 'discard' | 'tap'; candidates: ObjectId[]; count: number }[] = [];
  if (cost.tapOther) parts.push({ purpose: 'tap', candidates: tapCandidates(state, seat, cost.tapOther.what, self), count: cost.tapOther.count });
  if (cost.sacrifice) parts.push({ purpose: 'sacrifice', candidates: sacrificeCandidates(state, seat, cost.sacrifice.what, self), count: cost.sacrifice.count });
  if (cost.discard) parts.push({ purpose: 'discard', candidates: discardCandidates(state, seat, casting), count: cost.discard });
  for (const part of parts) {
    const given = out[part.purpose];
    if (given) {
      if (given.length !== part.count || new Set(given).size !== given.length || !given.every((id) => part.candidates.includes(id))) {
        throw new Error(`cannot ${part.purpose} those`);
      }
      continue;
    }
    if (part.candidates.length < part.count) throw new Error(`nothing enough to ${part.purpose}`);
    if (part.candidates.length === part.count) out[part.purpose] = part.candidates;
    else return { ask: part };
  }
  return { done: out };
}
