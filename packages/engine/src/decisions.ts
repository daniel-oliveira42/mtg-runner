/**
 * The engine never asks "what do you want to do?" — it asks "which of THESE?".
 * Every DecisionRequest enumerates the legal options, so a controller (human UI
 * or bot) chooses among them without knowing the rules. This is the single
 * decision that makes linear bots cheap.
 */
import type { ObjectId, Seat } from './ids';
import type { Effect, TargetSpec } from './effects';
import type { Step, Target } from './state';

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

export type TargetChoiceContext =
  | {
      kind: 'cast';
      objectId: ObjectId;
      fromZone: 'hand' | 'command';
      name: string;
      /** the spell's effect tree, so a bot can read polarity (hostile/friendly) before choosing */
      effect: Effect | null;
      payWith?: ObjectId[];
    }
  | {
      kind: 'activate';
      objectId: ObjectId;
      abilityIndex: number;
      name: string;
      effect: Effect | null;
    };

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
  | { id: number; seat: Seat; kind: 'bottom'; count: number; candidates: ObjectId[] };

/** What another seat is allowed to know about a pending decision. */
export interface PendingSummary {
  id: number;
  seat: Seat;
  kind: DecisionRequest['kind'];
}

export type Choice =
  | { kind: 'pass' }
  | { kind: 'playLand'; objectId: ObjectId }
  | { kind: 'cast'; objectId: ObjectId; payWith?: ObjectId[] }
  | { kind: 'activate'; objectId: ObjectId; abilityIndex: number }
  | { kind: 'targets'; targets: Target[] }
  /** abort a cast or an activation while choosing targets */
  | { kind: 'cancel' }
  | { kind: 'attackers'; attackers: { objectId: ObjectId; defender: Seat }[] }
  | { kind: 'blockers'; blockers: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: 'mulligan'; keep: boolean }
  | { kind: 'bottom'; objectIds: ObjectId[] };
