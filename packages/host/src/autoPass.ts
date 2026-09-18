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

/**
 * May this seat arm F6 right now? The other half of `shouldAutoPass`: that one
 * decides which windows the host answers, this one decides which window an F6
 * is answering FOR.
 *
 * A client's `pending` is released only once its animation queue drains, and
 * the host runs ahead of that queue — while an opponent's turn still plays on
 * screen the host may already be parked on your next main 1. Arming there
 * stamped F6 onto a turn you had not seen begin, and since F6 expires only on a
 * LATER turn's main 1 the whole turn was auto-passed down to the cleanup
 * discard. Requiring an open window of your own makes the two agree on "now".
 *
 * Disarming is deliberately not gated — with F6 live there is no window left to
 * cancel in.
 */
export function canArmPassTurn(pending: { seat: Seat; kind: DecisionRequest['kind'] } | null, youSeat: Seat): boolean {
  return pending !== null && pending.seat === youSeat && pending.kind === 'priority';
}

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
  /** stop at every priority window, including your own spells (Arena Ctrl / "segurar prioridade") */
  fullControl: boolean;
  /** yield until this seat's next main 1, through a non-empty stack too (Arena F6) */
  passTurn: boolean;
  /**
   * Turn the client was looking at when it armed F6. The host stamps expiry
   * from this, not `Host.state.turn.number` — a duplicate `options` after the
   * first drive already landed on the next own main 1 would otherwise re-arm
   * on that later turn and skip it too (React Strict Mode double-invokes the
   * setState updater that used to post the policy).
   */
  passTurnFrom?: number;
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
  /** present only while F6 is armed — the client's turn, not the host's */
  passTurnFrom?: number;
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
    ...(policy.passTurn && policy.passTurnFrom !== undefined ? { passTurnFrom: policy.passTurnFrom } : {}),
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
    ...(wire.passTurn && typeof wire.passTurnFrom === 'number' ? { passTurnFrom: wire.passTurnFrom } : {}),
    stops: new Set(wire.stops ?? []),
  };
}

export function shouldAutoPass(
  turn: { active: Seat; step: Step },
  /**
   * Controller of the stack top, or `null` when the stack is empty. Public
   * information — looking at who owns the object is not a timing leak (ADR-027
   * forbids keying on the hand, not on the stack).
   */
  topController: Seat | null,
  pending: DecisionRequest,
  policy: YieldPolicy,
): boolean {
  // targets / attackers / blockers / unscripted are never auto-answered
  if (pending.kind !== 'priority') return false;
  // F6: done this cycle — even through fullControl, holdOnce, own main, and the stack.
  // The client only arms the policy; Host.resume() is what actually passes.
  if (policy.passTurn) return true;
  if (policy.fullControl) return false;
  // a rewind armed this seat: it asked for this window on purpose
  if (policy.holdOnce) return false;
  // Something is resolving. Yield through another seat's turn (ADR-045) and
  // through your own object unless you held priority (`fullControl`): after you
  // cast, the table should not ask you to respond to yourself. An opponent's
  // object on your turn still stops — that is responding to them, not to you.
  if (topController !== null) {
    const ownObject = topController === pending.seat;
    if (!ownObject && (!policy.yieldOthers || turn.active === pending.seat)) return false;
  }
  const phase = phaseOf(turn.step);
  if (phase && policy.stops.has(phase)) return false;
  // Your own main and end step, empty stack: always confirm (even with only
  // pass). Cleanup discard (CR 514.1) runs after the end step, so yielding the
  // end window made "Mão acima do limite" land on a board that still looked
  // like main 2 and then closed the turn. A non-empty own stack already fell
  // through above; do not let this implicit stop pull you back into "Responder?"
  // on your own spell.
  const own = turn.active === pending.seat;
  const ownWindow = own && (turn.step === 'main1' || turn.step === 'main2' || turn.step === 'end');
  if (ownWindow && topController === null) return false;
  return true;
}
