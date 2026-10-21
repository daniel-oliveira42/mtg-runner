/**
 * GameState is plain JSON: serializable across the Worker boundary, savable,
 * and structurally shared between steps via Immer. Nothing in here is a class.
 */
import type { CardId, Counters, ObjectId, OracleId, PrintId, Seat } from './ids';
import type { CardDefinition, ManaType } from './cards';
import type { Ability, Condition, Effect, FaceScript, TargetSpec } from './effects';
import type { RngState } from './rng';
import type { DecisionRequest } from './decisions';
import type { Characteristics } from './characteristics';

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

/**
 * How the table plays. `'scripted'` (the default) is the rules engine:
 * priority, stack, combat, SBA, scripts. `'table'` is the EDHPlay-style table:
 * the engine keeps and ships state, the players do everything with `manual.*`.
 */
export type PlayMode = 'scripted' | 'table';

/** The phase marker a `'table'` game moves by hand; combat is kept as `beginCombat`. */
export type TableStep = 'untap' | 'upkeep' | 'draw' | 'main1' | 'beginCombat' | 'main2' | 'end';
export const TABLE_STEPS: readonly TableStep[] = ['untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'main2', 'end'];

/** The physical card (CardId) — stable for the whole game. */
export interface CardInstance {
  cardId: CardId;
  oracleId: OracleId;
  printId?: PrintId;
  owner: Seat;
  isToken: boolean;
}

export type ModifierFlag = 'cantAttack' | 'cantBlock' | 'losesAbilities' | 'doesntUntap' | 'unblockable';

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
  /** exiled face down: only its owner, `exiledBy` and seats it's revealed to may see it (ADR-029) */
  faceDown?: boolean;
  /** exiled face down by this seat, which may look at it as its owner does — "you may look at the exiled card" */
  exiledBy?: Seat;
  /** the zone this object came from — for a resolved spell, the zone it was cast from, never the stack (ADR-030) */
  enteredFrom?: Zone;
  /** attacking this planeswalker (of the player in `attacking`) rather than the player (ADR-033) */
  attackingPlaneswalker?: ObjectId | null;
  /** turn number a loyalty ability of this permanent was last activated (CR 606.3, ADR-033) */
  loyaltyTurn?: number;
  /** resolutions of this permanent's abilities this turn, by ability index (ADR-032) */
  resolved?: { turn: number; counts: Record<number, number> };
  /** turn each `oncePerTurn` triggered ability last triggered, by ability index (ADR-035) */
  triggeredTurn?: Record<number, number>;
  /** a seat other than the usual one may play this card from its zone (ADR-029) */
  mayPlay?: PlayPermission;
  /** the X its spell was cast with, read by its own triggered abilities (CR 107.3m, ADR-037) */
  xPaid?: number;
}

export interface EnteredRecord {
  objectId: ObjectId;
  controller: Seat;
  characteristics: Characteristics;
  token: boolean;
}

export interface PlayPermission {
  seat: Seat;
  /** 'endOfTurn' ends in this turn's cleanup; 'yourNextTurn' ends in the cleanup of `seat`'s next turn */
  until: 'endOfTurn' | 'yourNextTurn' | null;
  grantedTurn: number;
  /** mana may be spent as though it were mana of any color to cast it */
  anyColor?: true;
}

/** An emblem in a player's command zone: not a card, never leaves (ADR-029). */
export interface Emblem {
  id: number;
  controller: Seat;
  name: string;
  text: string;
  /** Optional image registry key; absent on older snapshots and custom emblems. */
  artId?: OracleId;
  /** an emblem's triggered abilities trigger from the command zone (ADR-032) */
  script?: FaceScript;
}

export type Target = { kind: 'object'; objectId: ObjectId } | { kind: 'player'; seat: Seat };

/**
 * Table mode: an arrow a player drew on the table — "this attacks that",
 * "this blocks that", or just "this, that" to show something. Nothing reads
 * it: no damage, no trigger, no legality. `attack` points at a seat or a
 * planeswalker; `block` points at a permanent that is the source of an
 * `attack` mark; `point` at any seat or permanent. Identified by
 * kind/source/target.
 */
export interface TableMark {
  kind: 'attack' | 'block' | 'point';
  source: ObjectId;
  target: Target;
  /** who drew it */
  by: Seat;
}

export interface StackItem {
  stackId: number;
  /** `'note'`: table mode's free-text item (`manual.stackNote`) — not a card, never resolves */
  kind: 'spell' | 'triggered' | 'activated' | 'note';
  controller: Seat;
  /** a note's text */
  name: string;
  description: string;
  /**
   * The source: the spell object for 'spell' (null once it resolves off the
   * stack is moot — it's popped first), the permanent for 'activated' (may
   * already be gone, e.g. a sacrificeSelf cost), null for 'triggered'. A
   * note's optional source card, wherever it was — it may have moved on.
   */
  objectId: ObjectId | null;
  /** null for a note: the item is public and its source may be face down */
  cardId: CardId | null;
  /** false = unscripted spell: the engine resolves nothing, the human does it on the table */
  scripted: boolean;
  permanent: boolean;
  effect: Effect | null;
  targetSpecs: TargetSpec[];
  targets: Target[];
  /** the value chosen for X when this went on the stack (CR 601.2b/602.2b); 0 when the cost had no {X} (ADR-025) */
  x: number;
  /** a modal spell's chosen modes, ascending — `effect`/`targetSpecs` are already those modes composed (ADR-042) */
  modes?: number[];
  /** a triggered ability's subject: the object and/or player the trigger is about (ADR-030) */
  subject?: ObjectId | null;
  subjectPlayer?: Seat | null;
  /** where a spell was cast from — what a permanent spell's `enteredFrom` becomes */
  castFrom?: Zone;
  /** an intervening "if" to check again on resolution (CR 603.4) */
  condition?: Condition;
  /** which of the source's abilities this is — `'resolvedThisTurn'` counts per ability (ADR-032) */
  abilityIndex?: number;
  /** the number a trigger's event carried — `'eventAmount'` (ADR-036) */
  amount?: number;
  /** objects the cost tapped, seen as `chosen` on resolution (ADR-041) */
  chosen?: ObjectId[];
}

/** Everything an effect reads besides the state: who, what, which targets, X, and what the last decision picked. */
export interface EffectEnv {
  controller: Seat;
  /** the source object (spell on the stack or the permanent whose ability this is); may be gone */
  self: ObjectId | null;
  targets: Target[];
  /** X as paid for this spell/ability (CR 107.3); 0 when there was no {X} (ADR-025) */
  x: number;
  subject?: ObjectId | null;
  subjectPlayer?: Seat | null;
  /** what the last decision of this resolution picked (ADR-030) */
  chosen?: ObjectId[];
  /** the ability of `self` that is resolving, when known (ADR-032) */
  abilityIndex?: number;
  /** the number the trigger's event carried: combat damage dealt (ADR-036) */
  amount?: number;
  /**
   * Last known information of targets this resolution already moved (CR 608.2h):
   * "its controller may search", "gains life equal to its power" after it left (ADR-036)
   */
  lastKnown?: Record<number, { controller: Seat; power: number; manaValue?: number }>;
}

/**
 * A spell or ability in the middle of resolving (ADR-030): the effects still
 * to run, in order, while a decision it asked for is pending. `finish` says
 * what happens once the queue is empty.
 */
export interface Resolution {
  env: EffectEnv;
  queue: Effect[];
  /** the asking effect whose answer is pending, when the answer needs more of it than the decision carries (`optional`) */
  pendingEffect?: Effect;
  finish:
    | { kind: 'spell'; stackId: number; name: string; controller: Seat; objectId: ObjectId }
    | { kind: 'ability'; stackId: number; name: string; controller: Seat; /** the source card, for a reflexive trigger once the source is gone */ cardId?: CardId };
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
  /** life gained since this turn began (ADR-036: Aerith's "if you gained life this turn") */
  lifeGainedThisTurn?: number;
  /** life lost since this turn began, damage included (ADR-040) */
  lifeLostThisTurn?: number;
  /** cards drawn this turn, any player's turn — "your second card each turn" */
  cardsDrawnThisTurn?: number;
  /** the life total this player started the game with (ADR-040) */
  startingLife?: number;
  /** additional land plays granted by effects this turn (ADR-041) */
  extraLandsThisTurn?: number;
  /**
   * Floating mana already produced this step (ADR-049): W/U/B/R/G/C, zeros omitted.
   * Complements `manaSources` — empty means `planPayment` is the same as before.
   */
  mana?: Partial<Record<ManaType, number>>;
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
  /** full cycle of alive seats from startingPlayer; bumps when the round leader begins a turn */
  round: number;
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
  /** combat phases begun this turn, this one included (ADR-036: "the first combat phase of the turn") */
  combatsThisTurn?: number;
}

/**
 * Pregame London mulligan, in progress (ADR-051): `kept` lists seats that
 * already kept a hand (and bottomed, if they mulliganed) — hidden information
 * already keeps one seat's decision independent of another's, so every alive
 * seat not yet in `kept` has its own request in `GameState.open` and decides
 * at the same time as everyone else, not one at a time. Once every alive seat
 * is in `kept`, this goes back to null and `beginTurn` runs.
 */
export interface MulliganState {
  kept: Seat[];
}

/** `GameConfig.startingPlayer` as a rule instead of a fixed seat (ADR-051). */
export type StartingPlayerRule = 'd20' | 'random';

/**
 * Who goes first, while it's being decided or once it's settled (ADR-051):
 * public regardless of the rule, since the client builds the "quem começa?"
 * panel from the view alone (online, the room may create the game before any
 * client connects, so the pregame's own events never reach a client — the
 * panel has to read the outcome back out of state instead).
 */
export interface FirstPlayerState {
  rule: StartingPlayerRule;
  /** bumps on a tie — round 1 always exists, `'random'` never bumps it */
  round: number;
  /** still in the running this round; only meaningful mid-roll (`chosen === null`) */
  contenders: Seat[];
  rolls: { seat: Seat; round: number; result: number }[];
  chosen: Seat | null;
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
  subject?: ObjectId | null;
  subjectPlayer?: Seat | null;
  abilityIndex?: number;
  amount?: number;
  /** a "one or more" zone trigger: the event it belongs to, so later cards of that event merge into it */
  batchKey?: number;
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
  /** fixed for the whole game — no action changes it */
  play: PlayMode;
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
  /**
   * How the table lays the battlefield out (`manual.reorderPermanents`) — display
   * only, every rule reads `battlefield`. Ids that left are skipped and
   * permanents missing from it follow in timestamp order (`displayOrder`).
   */
  boardOrder?: ObjectId[];
  /** last = top */
  stack: StackItem[];
  turn: TurnState;
  /**
   * The one decision the engine is waiting on outside the pregame (contract 1).
   * During the pregame (ADR-051), this MIRRORS `open[0]` (ordered from the
   * starting player) so every existing seat-at-a-time consumer — `drive`,
   * bots, `helpers.start()` — keeps working unmodified; `dispatch` validates a
   * `decide` against `open` directly, never against this mirror, so answering
   * out of `open[0]` order is not a "stale decision".
   */
  pending: DecisionRequest | null;
  /**
   * At most one request per seat, ordered from the starting player, that
   * seats answer side by side. During the pregame (ADR-051): each seat still
   * deciding a starting roll or a mulligan/bottom. In table mode after it: each
   * seat's own library session (`librarySearch`/`arrangeTop` opened by
   * `manual.*`), so one seat looking at its library never blocks another.
   * Always empty in the scripted game proper.
   */
  open: DecisionRequest[];
  /** who goes first and how that's being decided, or null when no rule was configured (ADR-051) */
  firstPlayer: FirstPlayerState | null;
  reveals: Reveal[];
  over: { winner: Seat | null } | null;
  /** null once every seat has kept a hand and the game proper has begun */
  mulligan: MulliganState | null;
  /** cards dealt on each mulligan draw (GameConfig.handSize, default 7) */
  handSize: number;
  /** trigger batches waiting to be ordered (if >1 item) and stacked/queued for a target — see TriggerBatch */
  triggerBatches: TriggerBatch[];
  /** Last battlefield subtypes of departed trigger subjects, keyed by their OLD ObjectId (CR 608.2h). */
  departedSubjectSubtypes?: Record<ObjectId, string[]>;
  /** Last power of departed trigger sources, keyed by their OLD ObjectId — "with greater power" after the source left (CR 608.2h). */
  departedSourcePower?: Record<ObjectId, number>;
  /** Permanents that entered the battlefield this turn, as they entered — "if another Human entered this turn" counts those that left. Cleared as each turn begins. */
  enteredThisTurn?: EnteredRecord[];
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
   * Scripted game only: at the table a session lives in `open` and parks nothing.
   */
  suspended: DecisionRequest | null;
  /** the spell or ability whose resolution is waiting on a decision (ADR-030) */
  resolution: Resolution | null;
  /** table mode: attack/block arrows drawn by hand; always empty in `'scripted'` */
  marks: TableMark[];
}

export type LibrarySession = Extract<DecisionRequest, { kind: 'librarySearch' | 'arrangeTop' }>;

export function isLibrarySession(r: DecisionRequest | null | undefined): r is LibrarySession {
  return r?.kind === 'librarySearch' || r?.kind === 'arrangeTop';
}

/** The library session `seat` is deciding, if any: its own entry in `open` at the table, `pending` in the scripted game. */
export function librarySessionOf(state: GameState, seat: Seat): LibrarySession | null {
  const r = state.open.find((x) => x.seat === seat) ?? (state.pending?.seat === seat ? state.pending : null);
  return isLibrarySession(r) ? r : null;
}

/** Every library session open right now — several at the table, at most one in the scripted game. */
export function librarySessions(state: GameState): LibrarySession[] {
  const out = state.open.filter(isLibrarySession);
  const p = state.pending;
  if (isLibrarySession(p) && !out.some((r) => r.id === p.id)) out.push(p);
  return out;
}

export interface EntryChoice {
  objectId: ObjectId;
  controller: Seat;
  /** Another effect puts this permanent onto the battlefield tapped. */
  keepTapped?: true;
}

/**
 * Normalizes a `GameState` snapshot saved before ADR-051 (simultaneous
 * pregame): adds `open`/`firstPlayer`, and reshapes an old-format `mulligan`
 * (`{ seat, phase }`, seat-at-a-time) into the current one (`{ kept }`) —
 * every seat before the one it names already kept a hand under the old rule.
 * A seat after it never got dealt one; `completeMigratedMulligan` (mulligan.ts)
 * finishes that half, since dealing cards needs a `Ctx` this pure function
 * doesn't have. Also gives a snapshot from before table marks an empty
 * `marks`. Idempotent — a no-op on an already-current state.
 */
export function migrateState(state: GameState): GameState {
  // A snapshot from before ADR-051 is, at runtime, not actually a `GameState`
  // yet — that's the whole point of this function — so the usual narrowing
  // rules fight the very checks it needs to make. `any` here is deliberate:
  // it's reading whatever JSON was actually on disk, not the current type.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = state as any;
  const open: DecisionRequest[] = Array.isArray(raw.open) ? raw.open : [];
  const firstPlayer: FirstPlayerState | null = raw.firstPlayer ?? null;
  let mulligan = raw.mulligan;
  let openOut = open;
  if (mulligan && typeof mulligan.seat === 'number') {
    const oldSeat: Seat = mulligan.seat;
    const kept: Seat[] = [];
    for (let s = 0; s < oldSeat; s++) if (!raw.players[s]?.lost) kept.push(s);
    mulligan = { kept };
    openOut = raw.pending ? [raw.pending] : [];
  }
  // A table snapshot from before per-seat library sessions kept its one session in `pending` alone.
  if (raw.play === 'table' && raw.turn?.number > 0 && openOut.length === 0 && isLibrarySession(raw.pending)) openOut = [raw.pending];
  return { ...raw, play: raw.play ?? 'scripted', open: openOut, firstPlayer, mulligan, marks: Array.isArray(raw.marks) ? raw.marks : [] };
}

/**
 * The battlefield as the table draws it: the ids `boardOrder` keeps that are
 * still there, then the rest in timestamp order — a permanent that just
 * entered (or came back with a new ObjectId) goes last.
 */
export function displayOrder(battlefield: readonly ObjectId[], boardOrder: readonly ObjectId[] | undefined): ObjectId[] {
  if (!boardOrder || boardOrder.length === 0) return [...battlefield];
  const present = new Set(battlefield);
  const kept = boardOrder.filter((id) => present.has(id));
  const known = new Set(kept);
  return [...kept, ...battlefield.filter((id) => !known.has(id))];
}
