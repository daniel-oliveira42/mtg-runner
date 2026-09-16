/**
 * Shared cost-payment logic for casting and activating (ADR-015): resolves a
 * controller's payment instruction against the current battlefield, either
 * settling on the sources to tap or asking the controller to confirm a plan
 * that would tap an unreserved creature.
 */
import type { GameState } from './state';
import type { ObjectId, Seat } from './ids';
import type { ManaCost } from './cards';
import type { PaymentPreference } from './decisions';
import { floatingMana, manaSources, paysCostWithPool, planPayment } from './options';

/** Either the controller's preference (used to plan a payment) or an exact answer to a `payment` decision. */
export type PaymentInstruction = PaymentPreference | { exact: ObjectId[] };

export type PaymentResult = { tap: ObjectId[] } | { ask: ObjectId[] };

export function settlePayment(state: GameState, seat: Seat, cost: ManaCost, instr: PaymentInstruction, exclude?: ObjectId): PaymentResult {
  if ('exact' in instr) {
    const ids = instr.exact;
    if (new Set(ids).size !== ids.length) throw new Error('duplicate mana source');
    const sources = manaSources(state, seat, exclude);
    const bySource = new Map(sources.map((s) => [s.objectId, s]));
    const chosen = ids.map((id) => {
      const s = bySource.get(id);
      if (!s) throw new Error(`cannot pay with ${id}`);
      return s;
    });
    if (!paysCostWithPool(cost, chosen, floatingMana(state, seat))) throw new Error('cannot pay mana cost');
    return { tap: ids };
  }

  const plan = planPayment(state, seat, cost, { prefer: instr.prefer, exclude });
  if (!plan) throw new Error('cannot pay mana cost');

  if (instr.confirmCreatures) {
    const preferredSet = new Set(instr.prefer ?? []);
    const sources = manaSources(state, seat, exclude);
    const bySource = new Map(sources.map((s) => [s.objectId, s]));
    // a dork that could block, or a Treasure that would be gone (ADR-030)
    const tapsUnrequestedCreature = plan.some((id) => !preferredSet.has(id) && (bySource.get(id)?.creature || bySource.get(id)?.sacrifice));
    if (tapsUnrequestedCreature) return { ask: plan };
  }

  return { tap: plan };
}
