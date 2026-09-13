/**
 * The engine hands priority to every seat at every step (upkeep, draw, begin
 * combat, end...). A human would be asked a dozen times per turn cycle, so the
 * client answers the empty windows itself — MTGA-style yield, not a stop on
 * every public window.
 *
 * This is a CLIENT policy, not a rule: every auto-pass still goes through
 * `apply`, so it emits `priorityPassed` and shows up in the log like any other
 * decision. Instant/Flash in hand never keys a skip: other seats see the delay.
 */
import type { DecisionRequest, Seat, Step } from '@mtg-runner/engine';

/** Arena-style phase strip. Combat covers every combat step; end covers cleanup. */
export type Phase = 'upkeep' | 'draw' | 'main1' | 'combat' | 'main2' | 'end';

export const PHASES: readonly Phase[] = ['upkeep', 'draw', 'main1', 'combat', 'main2', 'end'];

export const PHASE_LABEL: Record<Phase, string> = {
  upkeep: 'Manutenção',
  draw: 'Compra',
  main1: 'Principal',
  combat: 'Combate',
  main2: 'Principal',
  end: 'Final',
};

export function phaseOf(step: Step): Phase | null {
  switch (step) {
    case 'upkeep':
      return 'upkeep';
    case 'draw':
      return 'draw';
    case 'main1':
      return 'main1';
    case 'beginCombat':
    case 'declareAttackers':
    case 'declareBlockers':
    case 'combatDamage':
    case 'endCombat':
      return 'combat';
    case 'main2':
      return 'main2';
    case 'end':
    case 'cleanup':
      return 'end';
    case 'untap':
      return null;
  }
}

export interface YieldPolicy {
  /** stop at every priority window for this seat (Arena Ctrl / "controle total") */
  fullControl: boolean;
  /** yield until this seat's next main 1; still stop on a non-empty stack (Arena F6) */
  passTurn: boolean;
  /** stop when this seat has priority in a marked phase */
  stops: ReadonlySet<Phase>;
}

/** JSON form of YieldPolicy — Sets do not survive postMessage / WebSocket. */
export interface YieldPolicyWire {
  fullControl: boolean;
  passTurn: boolean;
  stops: Phase[];
}

export const DEFAULT_YIELD: YieldPolicy = {
  fullControl: false,
  passTurn: false,
  stops: new Set(),
};

export function wirePolicy(policy: YieldPolicy): YieldPolicyWire {
  return { fullControl: policy.fullControl, passTurn: policy.passTurn, stops: [...policy.stops] };
}

export function parsePolicy(wire: YieldPolicyWire): YieldPolicy {
  return {
    fullControl: !!wire.fullControl,
    passTurn: !!wire.passTurn,
    stops: new Set(wire.stops ?? []),
  };
}

export function shouldAutoPass(
  turn: { active: Seat; step: Step },
  stackSize: number,
  pending: DecisionRequest,
  policy: YieldPolicy,
): boolean {
  // targets / attackers / blockers / unscripted are never auto-answered
  if (pending.kind !== 'priority') return false;
  if (policy.fullControl) return false;
  // something is resolving: public, everyone already sees the stack
  if (stackSize > 0) return false;
  const phase = phaseOf(turn.step);
  // passTurn skips opted-in phase stops until the next main 1
  if (phase && policy.stops.has(phase) && !policy.passTurn) return false;
  // your own main with real options: publicly your turn to play — unless F6
  const ownMain = turn.active === pending.seat && (turn.step === 'main1' || turn.step === 'main2');
  if (ownMain && pending.options.length > 1 && !policy.passTurn) return false;
  return true;
}
