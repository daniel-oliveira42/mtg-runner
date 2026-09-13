/**
 * GameState is plain JSON: serializable across the Worker boundary, savable,
 * and structurally shared between steps via Immer. Nothing in here is a class.
 */
import type { CardId, Counters, ObjectId, OracleId, PrintId, Seat } from './ids';
import type { CardDefinition } from './cards';
import type { Ability, Effect, TargetSpec } from './effects';
import type { RngState } from './rng';
import type { DecisionRequest } from './decisions';

export type Zone = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'command' | 'stack';

export type Step =
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'main1'
  | 'beginCombat'
  | 'declareAttackers'
  | 'declareBlockers'
  | 'combatDamage'
  | 'endCombat'
  | 'main2'
  | 'end'
  | 'cleanup';

export const STEP_ORDER: readonly Step[] = [
  'untap',
  'upkeep',
  'draw',
  'main1',
  'beginCombat',
  'declareAttackers',
  'declareBlockers',
  'combatDamage',
  'endCombat',
  'main2',
  'end',
  'cleanup',
];

/** The physical card (CardId) — stable for the whole game. */
export interface CardInstance {
  cardId: CardId;
  oracleId: OracleId;
  printId?: PrintId;
  owner: Seat;
  isToken: boolean;
}

export type ModifierFlag = 'cantAttack' | 'cantBlock' | 'losesAbilities' | 'doesntUntap';

/** A continuous change applied to one object. `manual` ones are how the human keeps the bot's world model honest for unscripted static effects. */
export interface Modifier {
  id: number;
  source: 'manual' | 'effect';
  power?: number;
  toughness?: number;
  keywords?: string[];
  flags?: ModifierFlag[];
  until: 'endOfTurn' | null;
  note?: string;
}

/** The rules object (ObjectId) — new one on every zone change (CR 400.7). */
export interface GameObject {
  objectId: ObjectId;
  cardId: CardId;
  zone: Zone;
  controller: Seat;
  faceIndex: number;
  tapped: boolean;
  summoningSick: boolean;
  damage: number;
  deathtouched: boolean;
  counters: Record<string, number>;
  modifiers: Modifier[];
  /** seat being attacked, while attacking */
  attacking: Seat | null;
  /** true once this attacker has been legally blocked by at least one creature this combat
   * (kept even if every blocker dies before damage — CR 510.1c: a blocked attacker with no
   * blockers left deals no damage, unlike one that was simply never blocked) */
  blocked: boolean;
  /** attackers this object is blocking */
  blocking: ObjectId[];
  /** host this permanent is attached to (aura/equipment cardboard); null if free */
  attachedTo: ObjectId | null;
  enteredTurn: number;
  /** exiled face down: only its owner (and seats it's revealed to) may see it (ADR-029) */
  faceDown?: boolean;
  /** a seat other than the usual one may play this card from its zone (ADR-029) */
  mayPlay?: PlayPermission;
}

export interface PlayPermission {
  seat: Seat;
  /** 'endOfTurn' ends in this turn's cleanup; 'yourNextTurn' ends in the cleanup of `seat`'s next turn */
  until: 'endOfTurn' | 'yourNextTurn' | null;
  grantedTurn: number;
}

/** An emblem in a player's command zone: not a card, never leaves (ADR-029). */
export interface Emblem {
  id: number;
  controller: Seat;
  name: string;
  text: string;
}

export type Target = { kind: 'object'; objectId: ObjectId } | { kind: 'player'; seat: Seat };

export interface StackItem {
  stackId: number;
  kind: 'spell' | 'triggered' | 'activated';
  controller: Seat;
  name: string;
  description: string;
  /**
   * The source: the spell object for 'spell' (null once it resolves off the
   * stack is moot — it's popped first), the permanent for 'activated' (may
   * already be gone, e.g. a sacrificeSelf cost), null for 'triggered'.
   */
  objectId: ObjectId | null;
  cardId: CardId;
  /** false = unscripted spell: the engine resolves nothing, the human does it on the table */
  scripted: boolean;
  permanent: boolean;
  effect: Effect | null;
  targetSpecs: TargetSpec[];
  targets: Target[];
  /** the value chosen for X when this went on the stack (CR 601.2b/602.2b); 0 when the cost had no {X} (ADR-025) */
  x: number;
}

export interface PlayerState {
  seat: Seat;
  name: string;
  life: number;
  lost: boolean;
  lostReason: string | null;
  /** may perform manual.* actions (humans yes, bots no) */
  manualAllowed: boolean;
  landsPlayedThisTurn: number;
  commanders: CardId[];
  commanderCasts: Record<CardId, number>;
  /** damage received from each commander (by CardId) */
  commanderDamage: Record<CardId, number>;
  drewFromEmpty: boolean;
  /** times this seat has shuffled its hand back and redrawn (London mulligan) */
  mulligans: number;
  /** player counters: 'poison' (10 loses, CR 704.5c), 'energy', 'experience', … (ADR-029) */
  counters: Record<string, number>;
}

export interface PlayerZones {
  /** index 0 = top */
  library: ObjectId[];
  hand: ObjectId[];
  /** last = top */
  graveyard: ObjectId[];
  exile: ObjectId[];
  command: ObjectId[];
}

export interface Reveal {
  objectId: ObjectId;
  to: Seat[] | 'all';
  until: 'endOfTurn' | null;
}

export interface TurnState {
  number: number;
  active: Seat;
  step: Step;
  priority: Seat | null;
  /** seats that passed in succession since the last stack change */
  passed: Seat[];
  startingPlayer: Seat;
  /** defending seats still to declare blockers this combat */
  blockersPending: Seat[];
  attackersDeclared: boolean;
  /** only meaningful during the 'combatDamage' step; null outside it, or when no
   * participant has first/double strike (a single damage pass, as before this existed). */
  combatDamageSubstep: 'first' | 'regular' | null;
  /** seats that still need to discard down to the hand-size limit this cleanup (CR 514.1:
   * in practice at most the active seat — see Ruleset.maxHandSize — but shaped as a queue,
   * like blockersPending, so a future "each player discards" effect reuses it as-is) */
  discardPending: Seat[];
  /** additional combat phases still to come this turn (ADR-029: added by hand, e.g. Combat Celebrant) */
  extraCombats: number;
}

/**
 * Pregame London mulligan, in progress. `seat` is whoever is currently deciding;
 * once every seat has kept a hand (and bottomed, if they mulliganed), this goes
 * back to null and `beginTurn` runs. Sequential per seat — a fine M0
 * simplification, since hidden information already keeps decisions independent.
 */
export interface MulliganState {
  seat: Seat;
  phase: 'decide' | 'bottom';
}

/**
 * A triggered ability waiting for its target(s) to be chosen (`pending: 'targets'`
 * can only hold one decision at a time — ADR-003 — so simultaneous targeted
 * triggers queue up and are asked one at a time, right before priority would
 * otherwise be requested; see `requestPriority` in turn.ts).
 */
export interface QueuedTrigger {
  objectId: ObjectId | null;
  cardId: CardId;
  controller: Seat;
  name: string;
  ability: Extract<Ability, { kind: 'triggered' }>;
}

/**
 * A run of triggers that fired at the same time, from the same controller
 * (`fireTriggers` in `ctx.ts` groups them — APNAP already makes same-controller
 * triggers contiguous). A batch of exactly one item is `ordered` from birth,
 * matching the pre-ADR-018 behavior; a bigger batch needs a `kind: 'order'`
 * decision (CR 603.3b: the controller chooses the order) before any item in it
 * can stack or queue for a target.
 */
export interface TriggerBatch {
  controller: Seat;
  items: QueuedTrigger[];
  ordered: boolean;
}

export interface GameState {
  format: string;
  seed: number;
  rng: RngState;
  counters: Counters;
  /** the card pool used by this game, keyed by OracleId (tokens are added on creation) */
  defs: Record<OracleId, CardDefinition>;
  cards: Record<CardId, CardInstance>;
  objects: Record<ObjectId, GameObject>;
  players: PlayerState[];
  zones: PlayerZones[];
  /** ordered by timestamp */
  battlefield: ObjectId[];
  /** last = top */
  stack: StackItem[];
  turn: TurnState;
  pending: DecisionRequest | null;
  reveals: Reveal[];
  over: { winner: Seat | null } | null;
  /** null once every seat has kept a hand and the game proper has begun */
  mulligan: MulliganState | null;
  /** cards dealt on each mulligan draw (GameConfig.handSize, default 7) */
  handSize: number;
  /** trigger batches waiting to be ordered (if >1 item) and stacked/queued for a target — see TriggerBatch */
  triggerBatches: TriggerBatch[];
  /**
   * Permanents that entered tapped with a way to have entered untapped (shock
   * lands pay life, snarls reveal a card): asked as `kind: 'enterUntapped'`
   * before triggers and priority (ADR-028).
   */
  entryChoices: EntryChoice[];
  /** the monarch and who has the initiative, if anyone (ADR-029) */
  designations: { monarch: Seat | null; initiative: Seat | null };
  emblems: Emblem[];
  /**
   * The decision a manual library session (`librarySearch`/`arrangeTop`
   * opened by `manual.*`) put on hold; restored and re-asked when it ends (ADR-029).
   */
  suspended: DecisionRequest | null;
}

export interface EntryChoice {
  objectId: ObjectId;
  controller: Seat;
}
