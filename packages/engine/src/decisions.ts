/**
 * The engine never asks "what do you want to do?" — it asks "which of THESE?".
 * Every DecisionRequest enumerates the legal options, so a controller (human UI
 * or bot) chooses among them without knowing the rules. This is the single
 * decision that makes linear bots cheap.
 */
import type { CardId, ObjectId, Seat } from './ids';
import type { Effect, TargetSpec } from './effects';
import type { Step, Target } from './state';
import type { ManaSource } from './options';

export type PriorityOption =
  | { kind: 'pass' }
  | { kind: 'playLand'; objectId: ObjectId; name: string }
  | {
      kind: 'cast';
      objectId: ObjectId;
      name: string;
      scripted: boolean;
      fromZone: 'hand' | 'command';
      manaValue: number;
      permanent: boolean;
      needsTargets: boolean;
    }
  /**
   * A generic activated ability (CR 602) — not a mana ability, which never
   * shows up here (it doesn't use priority; see effects.ts `kind: 'mana'`).
   * `abilityIndex` picks which of the source's script.abilities this is, since
   * one permanent can have more than one.
   */
  | {
      kind: 'activate';
      objectId: ObjectId;
      abilityIndex: number;
      name: string;
      manaCost?: string;
      needsTargets: boolean;
    };

/**
 * How to pay a mana cost, chosen by the controller BEFORE the engine settles
 * it (ADR-015): `prefer` reserves sources — used first, in this order — and
 * `confirmCreatures` asks the controller before the plan taps a creature that
 * wasn't reserved, rather than tapping a mana dork silently out from under a
 * potential blocker.
 */
export interface PaymentPreference {
  prefer?: ObjectId[];
  confirmCreatures?: boolean;
}

export type TargetChoiceContext =
  | {
      kind: 'cast';
      objectId: ObjectId;
      fromZone: 'hand' | 'command';
      name: string;
      /** the spell's effect tree, so a bot can read polarity (hostile/friendly) before choosing */
      effect: Effect | null;
      pay?: PaymentPreference;
    }
  | {
      kind: 'activate';
      objectId: ObjectId;
      abilityIndex: number;
      name: string;
      effect: Effect | null;
      pay?: PaymentPreference;
    }
  /**
   * A triggered ability (CR 603) that requires a target — unlike cast/activate,
   * there is no cost to have paid or un-pay: the ability already triggered and
   * MUST go on the stack if it has a legal target (CR 603.2/603.3b), so this
   * context never carries a `cancel`-able `pay` and `Choice.cancel` is refused
   * for it (see engine.ts).
   */
  | {
      kind: 'trigger';
      objectId: ObjectId | null;
      cardId: CardId;
      controller: Seat;
      name: string;
      effect: Effect;
    };

/** What `finishCast`/`finishActivate` still needs once targets (if any) are settled. */
export type PaymentChoiceContext =
  | { kind: 'cast'; objectId: ObjectId; fromZone: 'hand' | 'command'; name: string; targets: Target[] }
  | { kind: 'activate'; objectId: ObjectId; abilityIndex: number; name: string; targets: Target[] };

export type DecisionRequest =
  | { id: number; seat: Seat; kind: 'priority'; step: Step; options: PriorityOption[] }
  | {
      id: number;
      seat: Seat;
      kind: 'targets';
      context: TargetChoiceContext;
      specs: TargetSpec[];
      /** legal[i] = the legal targets for specs[i]; M0 requires exactly one per spec */
      legal: Target[][];
    }
  | {
      id: number;
      seat: Seat;
      kind: 'attackers';
      candidates: { objectId: ObjectId; name: string; defenders: Seat[] }[];
    }
  | {
      id: number;
      seat: Seat;
      kind: 'blockers';
      attackers: { objectId: ObjectId; name: string; attacking: Seat }[];
      candidates: { objectId: ObjectId; name: string; canBlock: ObjectId[] }[];
    }
  /** London mulligan: keep this 7-card hand, or shuffle it back and draw 7 again. */
  | { id: number; seat: Seat; kind: 'mulligan'; mulligans: number }
  /** kept a hand after mulliganing: put `count` cards from it on the bottom, in any order. */
  | { id: number; seat: Seat; kind: 'bottom'; count: number; candidates: ObjectId[] }
  /**
   * The chosen payment (or the plan's default) would tap a creature the
   * controller did not reserve (ADR-015) — asked only when the controller set
   * `confirmCreatures`. `suggested` is the plan's own pick: legal to confirm
   * as-is.
   */
  | {
      id: number;
      seat: Seat;
      kind: 'payment';
      context: PaymentChoiceContext;
      cost: string;
      sources: ManaSource[];
      suggested: ObjectId[];
    }
  /**
   * Two or more of the controller's own triggered abilities fired at the same
   * time (CR 603.3b) — the controller orders them before any goes on the
   * stack or queues for a target. `items[i].id` is a plain index into the
   * batch (0..items.length-1), not a global decision id.
   */
  | { id: number; seat: Seat; kind: 'order'; items: { id: number; label: string }[] }
  /** cleanup hand-size limit (CR 514.1): discard exactly `count` cards from `candidates` (the whole hand). */
  | { id: number; seat: Seat; kind: 'discard'; count: number; candidates: ObjectId[] };

/** What another seat is allowed to know about a pending decision. */
export interface PendingSummary {
  id: number;
  seat: Seat;
  kind: DecisionRequest['kind'];
}

export type Choice =
  | { kind: 'pass' }
  | { kind: 'playLand'; objectId: ObjectId }
  | { kind: 'cast'; objectId: ObjectId; pay?: PaymentPreference }
  | { kind: 'activate'; objectId: ObjectId; abilityIndex: number; pay?: PaymentPreference }
  | { kind: 'targets'; targets: Target[] }
  /** abort a cast or an activation while choosing targets, or while confirming payment */
  | { kind: 'cancel' }
  | { kind: 'attackers'; attackers: { objectId: ObjectId; defender: Seat }[] }
  | { kind: 'blockers'; blockers: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: 'mulligan'; keep: boolean }
  | { kind: 'bottom'; objectIds: ObjectId[] }
  /** the exact set of sources to tap, answering a `payment` decision */
  | { kind: 'payment'; sources: ObjectId[] }
  /** a permutation of the pending order decision's `items[].id` */
  | { kind: 'order'; order: number[] }
  /** answers a `discard` decision: exactly `count` objectIds from `candidates` */
  | { kind: 'discard'; objectIds: ObjectId[] };
