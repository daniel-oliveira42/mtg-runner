/**
 * The engine hands priority to every seat at every step (upkeep, draw, begin
 * combat, end...). A human holding an instant would be asked a dozen times per
 * turn cycle, so the client answers the empty windows itself.
 *
 * This is a CLIENT policy, not a rule: every auto-pass still goes through
 * `apply`, so it emits `priorityPassed` and shows up in the log like any other
 * decision. `holdPriority` turns it off entirely (debug mode).
 */
import type { DecisionRequest, Seat, Step } from '@mtg-runner/engine';

export interface AutoPassOptions {
  /** stop at every priority window, even the empty ones */
  holdPriority: boolean;
}

export function shouldAutoPass(
  turn: { active: Seat; step: Step },
  stackSize: number,
  pending: DecisionRequest,
  opts: AutoPassOptions,
): boolean {
  // targets / attackers / blockers are never auto-answered
  if (pending.kind !== 'priority') return false;
  if (opts.holdPriority) return false;
  // nothing but 'pass' on offer: there is no decision to take
  if (pending.options.length <= 1) return true;
  // something is resolving: the player may want to respond
  if (stackSize > 0) return false;
  // your own main phase with real options: that is where you play
  const ownMain = turn.active === pending.seat && (turn.step === 'main1' || turn.step === 'main2');
  return !ownMain;
}
