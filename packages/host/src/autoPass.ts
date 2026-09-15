/**
 * The engine hands priority to every seat at every step (upkeep, draw, begin
 * combat, end...). A human would be asked a dozen times per turn cycle, so the
 * host answers those windows from a per-seat policy — MTGA-style yield, not a
 * stop on every public window.
 *
 * Policy, not rule: every auto-pass still goes through `apply`, so it emits
 * `priorityPassed` and shows up in the log like any other decision.
 *
 * Nothing here may key on a seat's hand (ADR-027): stopping only when you hold
 * a trick would tell the table you hold one. ADR-045 goes the other way and
 * yields through a non-empty stack as well — with nothing ever waiting there is
 * no timing channel at all — and makes `Host.rewind` the safety net instead.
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
  /** yield until this seat's next main 1, through a non-empty stack too (Arena F6) */
  passTurn: boolean;
  /**
   * Yield every window on another seat's turn, non-empty stack included
   * (ADR-045). Persistent and on by default: with four humans the table only
   * moves if nobody has to confirm each other player's spell.
   */
  yieldOthers: boolean;
  /**
   * One-shot: take the next window for real instead of yielding it. Armed by
   * `Host.rewind` — without it the re-drive is deterministic and would auto-pass
   * the asking seat all over again — and cleared once that window is served.
   */
  holdOnce: boolean;
  /** stop when this seat has priority in a marked phase */
  stops: ReadonlySet<Phase>;
}

/** JSON form of YieldPolicy — Sets do not survive postMessage / WebSocket. */
export interface YieldPolicyWire {
  fullControl: boolean;
  passTurn: boolean;
  yieldOthers?: boolean;
  holdOnce?: boolean;
  stops: Phase[];
}

export const DEFAULT_YIELD: YieldPolicy = {
  fullControl: false,
  passTurn: false,
  yieldOthers: true,
  holdOnce: false,
  stops: new Set(),
};

export function wirePolicy(policy: YieldPolicy): YieldPolicyWire {
  return {
    fullControl: policy.fullControl,
    passTurn: policy.passTurn,
    yieldOthers: policy.yieldOthers,
    holdOnce: policy.holdOnce,
    stops: [...policy.stops],
  };
}

export function parsePolicy(wire: YieldPolicyWire): YieldPolicy {
  return {
    fullControl: !!wire.fullControl,
    passTurn: !!wire.passTurn,
    // absent means an older client or snapshot: take the ADR-045 default
    yieldOthers: wire.yieldOthers !== false,
    holdOnce: !!wire.holdOnce,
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
  // a rewind armed this seat: it asked for this window on purpose
  if (policy.holdOnce) return false;
  // Something is resolving. Yielding through it is what makes a four-human
  // table flow (ADR-045), but only where the seat opted in: on your own turn
  // you are the one driving the stack, so you still get asked.
  if (stackSize > 0 && !policy.passTurn) {
    if (!policy.yieldOthers || turn.active === pending.seat) return false;
  }
  const phase = phaseOf(turn.step);
  // passTurn skips opted-in phase stops until the next main 1
  if (phase && policy.stops.has(phase) && !policy.passTurn) return false;
  // your own main: always confirm end of turn (even with only pass) — unless F6
  const ownMain = turn.active === pending.seat && (turn.step === 'main1' || turn.step === 'main2');
  if (ownMain && !policy.passTurn) return false;
  return true;
}
