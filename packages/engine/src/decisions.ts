/**
 * The engine never asks "what do you want to do?" — it asks "which of THESE?".
 * Every DecisionRequest enumerates the legal options, so a controller (human UI
 * or bot) chooses among them without knowing the rules. This is the single
 * decision that makes linear bots cheap.
 */
import type { CardId, ObjectId, Seat } from './ids';
import type { Condition, Effect, TargetSpec } from './effects';
import type { Step, Target } from './state';
import type { ManaSource } from './options';
import type { CostPicks } from './costs';

/** Why a `loopBreak` decision opened (ADR-052). Lives here to avoid a decisions↔runaway cycle via state. */
export type LoopBreakReason = 'stack' | 'triggers' | 'objects' | 'events' | 'sba' | 'resolution' | 'drive';

/** Where a spell or land is being played from. Hand and command are the historic pair; exile/graveyard are cardboard play-from-zone (ADR-027). */
export type CastFromZone = 'hand' | 'command' | 'exile' | 'graveyard';

export type PriorityOption =
  | { kind: 'pass' }
  /** `faceIndex: 1` plays the land back face of a modal double-faced card (ADR-035) */
  | { kind: 'playLand'; objectId: ObjectId; name: string; faceIndex?: number }
  | {
      kind: 'cast';
      objectId: ObjectId;
      name: string;
      scripted: boolean;
      fromZone: CastFromZone;
      manaValue: number;
      /** how many `{X}` symbols the printed cost has (ADR-025); 0 for a cost with no X */
      x: number;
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
      /** how many `{X}` symbols `manaCost` has (ADR-025); 0 for a cost with no X */
      x: number;
      needsTargets: boolean;
      /** a loyalty ability's cost: +1, −2, 0 (ADR-033) */
      loyalty?: number;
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
      fromZone: CastFromZone;
      name: string;
      /** the spell's effect tree, so a bot can read polarity (hostile/friendly) before choosing */
      effect: Effect | null;
      /** X as already chosen (CR 601.2b comes before 601.2c); 0 when the cost had no X (ADR-025) */
      x: number;
      pay?: PaymentPreference;
      /** a modal spell's modes as already announced (CR 601.2b, ADR-042); `effect`/specs are already the composed ones */
      modes?: number[];
    }
  | {
      kind: 'activate';
      objectId: ObjectId;
      abilityIndex: number;
      name: string;
      effect: Effect | null;
      /** X as already chosen (CR 602.2b comes before 602.2c); 0 when the cost had no X (ADR-025) */
      x: number;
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
      subject?: ObjectId | null;
      subjectPlayer?: Seat | null;
      condition?: Condition;
      abilityIndex?: number;
      amount?: number;
    };

/** What `finishCast`/`finishActivate` still needs once targets (if any) are settled. */
export type PaymentChoiceContext =
  | { kind: 'cast'; objectId: ObjectId; fromZone: CastFromZone; name: string; targets: Target[]; x: number; picks?: CostPicks; modes?: number[] }
  | { kind: 'activate'; objectId: ObjectId; abilityIndex: number; name: string; targets: Target[]; x: number; picks?: CostPicks };

/** What a cast/activation still needs once X (if any) is chosen — CR 601.2b/602.2b comes first. */
export type XChoiceContext =
  | { kind: 'cast'; objectId: ObjectId; fromZone: CastFromZone; name: string; pay?: PaymentPreference; modes?: number[] }
  | { kind: 'activate'; objectId: ObjectId; abilityIndex: number; name: string; pay?: PaymentPreference };

/** What a modal spell's cast still needs once its modes are chosen — nothing is decided before them (ADR-042). */
export type ModeChoiceContext = { kind: 'cast'; objectId: ObjectId; fromZone: CastFromZone; name: string; pay?: PaymentPreference };

export type DecisionRequest =
  | { id: number; seat: Seat; kind: 'priority'; step: Step; options: PriorityOption[] }
  /**
   * ADR-051: who goes first, decided by a d20 roll — every seat still in the
   * running rolls at once (`GameState.open`, not the old one-seat-at-a-time
   * `pending`); highest starts, a tie rerolls only among the tied (`round`
   * bumps, `sides` is always 20 for now but carried so a future rule need not
   * add a new kind).
   */
  | { id: number; seat: Seat; kind: 'startingRoll'; round: number; sides: number }
  /**
   * CR 601.2b/700.2: a modal spell's caster announces which modes it has —
   * between `min` and `max` different ones, answered in printed order — before
   * X and targets. `modes` lists every mode in printed order; `legal: false`
   * is a mode that needs a target no object or player can be right now, which
   * can't be chosen (CR 700.2a) (ADR-042).
   */
  | {
      id: number;
      seat: Seat;
      kind: 'chooseModes';
      context: ModeChoiceContext;
      min: number;
      max: number;
      modes: { label: string; legal: boolean }[];
    }
  /**
   * CR 601.2b/602.2b: the caster/activator announces a value for X before
   * targets are chosen and before the cost is determined or paid. `options` is
   * every value the seat's available mana can actually cover right now,
   * ascending, always starting at 0 (ADR-003: the engine enumerates, never a
   * free-form number; ADR-025).
   */
  | { id: number; seat: Seat; kind: 'chooseX'; context: XChoiceContext; cost: string; xCount: number; options: number[] }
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
      /** opponents' planeswalkers any attacker may attack instead of their controller (ADR-033) */
      planeswalkers: { objectId: ObjectId; name: string; controller: Seat }[];
    }
  | {
      id: number;
      seat: Seat;
      kind: 'blockers';
      attackers: { objectId: ObjectId; name: string; attacking: Seat }[];
      candidates: { objectId: ObjectId; name: string; canBlock: ObjectId[] }[];
    }
  /**
   * London mulligan: keep this hand, or shuffle it back and draw again.
   * `canMulligan` is false once further mulligans would bottom more cards than
   * the hand holds, after the format's free mulligans — only keep remains legal.
   */
  | { id: number; seat: Seat; kind: 'mulligan'; mulligans: number; canMulligan: boolean }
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
  | { id: number; seat: Seat; kind: 'discard'; count: number; candidates: ObjectId[] }
  /**
   * An unscripted spell (or unscripted permanent ETB) just left the stack.
   * The engine already moved the card; the controller now executes the oracle
   * text with `manual.*` and answers `done` (ADR-027). Cancel is refused.
   */
  /**
   * Looking through a library (ADR-029): `cards` is the whole library, in
   * order, shown only to the decider (`project` grants it); `candidates` are
   * the ones that may be picked, up to `max`, each sent to one of
   * `destinations`. The library is shuffled afterwards when `mustShuffle` —
   * a manual look may leave it as it is.
   */
  | {
      id: number;
      seat: Seat;
      kind: 'librarySearch';
      player: Seat;
      cards: ObjectId[];
      candidates: ObjectId[];
      max: number;
      destinations: SearchDestination[];
      mustShuffle: boolean;
      /** `effect`: a resolving spell or ability asked (ADR-030); `manual` or absent: a hand gesture (ADR-029) */
      origin?: 'manual' | 'effect';
      /** found cards put onto the battlefield enter tapped */
      tapped?: boolean;
      /** a look at the top of the library, not a search: no shuffle afterwards (ADR-039) */
      fromTop?: boolean;
    }
  /**
   * The top `cards` of a library, top first, seen only by the decider: each
   * one goes to one of `destinations` (scry = top/bottom, surveil =
   * top/graveyard) and the ones kept on top or bottom are in the order given (ADR-029).
   */
  | {
      id: number;
      seat: Seat;
      kind: 'arrangeTop';
      player: Seat;
      cards: ObjectId[];
      destinations: ArrangeDestination[];
      origin?: 'manual' | 'effect';
      /** Only manual sessions offer cancel, battlefield entry and optional shuffle. */
      manualLook?: 'all' | 'top';
    }
  /**
   * Pick between `min` and `max` of `candidates` (ADR-030): cards to discard,
   * permanents to sacrifice to an edict. Always the affected player's own choice.
   */
  | {
      id: number;
      seat: Seat;
      kind: 'chooseObjects';
      purpose: 'discard' | 'sacrifice' | 'move' | 'tap';
      candidates: ObjectId[];
      min: number;
      max: number;
      label: string;
      /** set when this pays a cost of a cast/activation in progress (cancel aborts it) rather than an effect */
      forCost?: PaymentChoiceContext & { pay?: PaymentPreference };
    }
  /** "You may [pay `cost`]" in the middle of a resolution (ADR-030) — only asked when it could be accepted */
  | { id: number; seat: Seat; kind: 'optional'; prompt: string; cost?: string }
  /**
   * A permanent entered tapped but the controller could have had it enter
   * untapped (ADR-028): pay `payLife` life (shock lands), or reveal one of
   * `reveal` from hand (snarls). Either list may be absent when that way out
   * isn't available right now; declining leaves it tapped. Cancel is refused.
   */
  | {
      id: number;
      seat: Seat;
      kind: 'enterUntapped';
      objectId: ObjectId;
      name: string;
      payLife?: number;
      reveal?: ObjectId[];
    }
  | {
      id: number;
      seat: Seat;
      kind: 'resolveUnscripted';
      name: string;
      stackId: number;
      objectId: ObjectId | null;
      permanent: boolean;
      oracleText: string;
      /** the card's own how-to for the table (`FaceScript.manualText`, ADR-034) — "Escolha um: …" */
      manualText?: string[];
    }
  /**
   * A hard cap tripped (or the table declared a loop shortcut). Mandatory: draw
   * or name a living winner. `cancel` is refused (ADR-052).
   */
  | { id: number; seat: Seat; kind: 'loopBreak'; reason: LoopBreakReason; alive: Seat[] };
export type SearchDestination = 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'top' | 'bottom';
export type ArrangeDestination = 'top' | 'bottom' | 'graveyard' | 'exile' | 'hand' | 'battlefield';

/** What another seat is allowed to know about a pending decision. */
export interface PendingSummary {
  id: number;
  seat: Seat;
  kind: DecisionRequest['kind'];
}

export type Choice =
  | { kind: 'pass' }
  /** answers `startingRoll`: roll your d20 (ADR-051) — nothing to pick, the result is the engine's RNG */
  | { kind: 'startingRoll' }
  | { kind: 'playLand'; objectId: ObjectId; faceIndex?: number }
  | { kind: 'cast'; objectId: ObjectId; pay?: PaymentPreference }
  | { kind: 'activate'; objectId: ObjectId; abilityIndex: number; pay?: PaymentPreference }
  | { kind: 'targets'; targets: Target[] }
  /** answers a `chooseX` decision: one of the enumerated `options` (ADR-025) */
  | { kind: 'chooseX'; x: number }
  /** answers `chooseModes`: indices of `legal` modes, ascending, no repeats, between `min` and `max` of them (ADR-042) */
  | { kind: 'chooseModes'; modes: number[] }
  /** abort a cast or an activation while choosing modes, choosing X, choosing targets, or confirming payment */
  | { kind: 'cancel' }
  /** `planeswalker`: attack that planeswalker, controlled by `defender`, instead of the player (ADR-033) */
  | { kind: 'attackers'; attackers: { objectId: ObjectId; defender: Seat; planeswalker?: ObjectId }[] }
  | { kind: 'blockers'; blockers: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: 'mulligan'; keep: boolean }
  | { kind: 'bottom'; objectIds: ObjectId[] }
  /** the exact set of sources to tap, answering a `payment` decision */
  | { kind: 'payment'; sources: ObjectId[] }
  /** a permutation of the pending order decision's `items[].id` */
  | { kind: 'order'; order: number[] }
  /** answers a `discard` decision: exactly `count` objectIds from `candidates` */
  | { kind: 'discard'; objectIds: ObjectId[] }
  /** answers `resolveUnscripted`: the cardboard effect has been applied (or declined socially) */
  | { kind: 'done' }
  /** answers `enterUntapped`: stay tapped, pay the life, or reveal one of the offered cards */
  | { kind: 'enterUntapped'; with: 'decline' | 'payLife' | { reveal: ObjectId } }
  /** answers `librarySearch`: up to `max` candidates, each to an offered destination; `shuffle` is forced when `mustShuffle` */
  | { kind: 'librarySearch'; picks: { objectId: ObjectId; to: SearchDestination; tapped?: boolean }[]; shuffle: boolean }
  /** answers `arrangeTop`: every card exactly once; top/bottom keep the order given (first = nearest the top) */
  | { kind: 'arrangeTop'; placements: { objectId: ObjectId; to: ArrangeDestination; tapped?: boolean }[]; shuffle?: boolean }
  | { kind: 'chooseObjects'; objectIds: ObjectId[] }
  | { kind: 'optional'; accept: boolean }
  | { kind: 'loopBreak'; result: { kind: 'draw' } | { kind: 'winner'; seat: Seat } };
