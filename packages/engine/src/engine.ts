/**
 * apply(state, action) → { steps, state, pending, error? }
 *
 * - One {event, state} per semantic event, in order.
 * - `pending` is always set while the game is running: the engine is always
 *   waiting for exactly one seat to choose among enumerated options.
 * - Any invalid action returns `error` and leaves the state untouched (atomic).
 */
import type { GameObject, GameState, PlayerState, PlayerZones } from './state';
import type { Action, TokenOverrides } from './actions';
import { attachmentWouldCycle } from './attachments';
import { handlerOf } from './handler';
import type { DecisionRequest, Choice } from './decisions';
import type { CardDefinition, TokenSpec } from './cards';
import { copiedOracleId, isScripted, MANA_TYPES, parseManaCost } from './cards';
import { closeSession, finishArrange, finishSearch, openManualLookLibrary, openManualLookTop, openManualSearch, refreshSession, shuffleLibrary } from './library';
import { answerChooseObjects, answerOptional, continueResolution, runManaSideEffects } from './interpreter';
import { nextInt } from './rng';
import { faceOf } from './characteristics';
import { unsupportedScriptFeatures } from './effects';
import { PT_CORRECTION, normalizeCounterName } from './ptCounters';
import type { CardId, ObjectId, OracleId, PrintId, Seat } from './ids';
import { initialCounters } from './ids';
import { rngFromWords, seedRng, shuffleInPlace } from './rng';
import {
  addCounters,
  addModifier,
  changeLife,
  changeMana,
  createToken,
  drawCards,
  finishLoopBreak,
  isCommanderCard,
  millCards,
  moveCard,
  openLoopBreak,
  putInGraveyardOrCommandZone,
  removeModifier,
  setOpen,
  tapObject,
  Ctx,
  type Step,
} from './ctx';
import { getRuleset } from './rules/format';
import {
  askNextBlockers,
  declareAttackers,
  declareBlockers,
  declareDiscard,
  afterResolution,
  finishEnterUntapped,
  finishOrder,
  finishTrigger,
  reissueEnterUntapped,
  losePlayer,
  enterStep,
  nextStep,
  onPass,
  passTableTurn,
  requestPriority,
  reissueDiscard,
  reissueOrder,
  reissueResolveUnscripted,
  reissueTriggerTargets,
  attackablePlaneswalkers,
  attackerCandidates,
  blockerCandidates,
  checkStateBasedActions,
} from './turn';
import { beginCast, cancelCast, chooseCastTargets, chooseCastX, finishCast, playLand, validateModes, validateTargets } from './cast';
import { beginActivate, chooseActivateTargets, finishActivate } from './activate';
import { chooseBottom, completeMigratedMulligan, decideMulligan, reconcileMulligan } from './mulligan';
import { decideStartingRoll, reconcileRoll, startPregame } from './pregame';
import { computeCharacteristics, latentPowerToughness } from './characteristics';
import { canDeclareLoop, type LoopBreakReason } from './runaway';
import { manaSideEffects, manaSources } from './options';
import type { PlayMode, StartingPlayerRule } from './state';
import { TABLE_STEPS, displayOrder, isLibrarySession, type LibrarySession } from './state';
import { pruneSubjectMemory } from './trigger-subjects';
import { addMarks, clearMarks, pruneMarks, removeMarks } from './marks';
import { seesObject } from './view';
export interface DeckEntry {
  oracleId: OracleId;
  count: number;
  printId?: PrintId;
}
export interface DeckList {
  cards: DeckEntry[];
  /** commander(s) — start in the command zone (Commander format only) */
  commanders?: OracleId[];
}
export interface PlayerConfig {
  name: string;
  deck: DeckList;
  /** humans: true (may play "papelão"); bots: false */
  manualAllowed?: boolean;
}
export interface GameConfig {
  seed: number;
  /**
   * When set, the RNG starts from these 128 bits (`rngFromWords`) and `seed`
   * no longer drives it. An online room rolls them from crypto so no seat can
   * search the deal out of its own hand; solo games and the sim leave it out
   * and stay reproducible from `seed`.
   */
  entropy?: readonly [number, number, number, number];
  format: 'commander' | 'freeform';
  players: PlayerConfig[];
  defs: CardDefinition[];
  /**
   * A fixed seat (or omitted, defaulting to seat 0) is today's behavior — no
   * roll, no extra event. `'d20'`/`'random'` hand the choice to `startPregame`
   * (ADR-051): the initial `turn.active`/`startingPlayer` below is a
   * placeholder either way, overwritten once the rule resolves.
   */
  startingPlayer?: Seat | StartingPlayerRule;
  startingLife?: number;
  handSize?: number;
  /** throw if a scripted card uses features the M0 engine cannot run (default true) */
  strictScripts?: boolean;
  /**
   * Omitted or `'scripted'`: today's rules engine. `'table'`: the EDHPlay-style
   * table — no priority, triggers, combat damage or SBA, scripts ignored; every
   * seat must be human (`manualAllowed`), and one seat alone is the goldfish.
   */
  play?: PlayMode;
}

export interface StepResult {
  steps: Step[];
  state: GameState;
  pending: DecisionRequest | null;
  error?: string;
}

export function createGame(config: GameConfig): StepResult {
  const ruleset = getRuleset(config.format);
  const play: PlayMode = config.play ?? 'scripted';
  if (play !== 'scripted' && play !== 'table') throw new Error(`unknown play mode ${String(play)}`);
  const defs: Record<OracleId, CardDefinition> = {};
  for (const d of config.defs) {
    defs[d.oracleId] = d;
    // a table game never runs a script, so it never refuses one either
    if (play === 'scripted' && config.strictScripts !== false && isScripted(d)) {
      const problems = unsupportedScriptFeatures(d.faces[0]!.script!);
      if (problems.length) throw new Error(`${d.name}: ${problems.join(', ')}`);
    }
  }

  const n = config.players.length;
  if (play === 'table') {
    if (n < 1) throw new Error('need at least one player');
    if (config.players.some((p) => p.manualAllowed === false)) throw new Error('table mode has no bots: every seat must allow manual actions');
  } else if (n < 2) throw new Error('need at least two players');
  // the goldfish has nobody to roll against: its only seat is already the active one
  const rule = play === 'table' && n === 1 ? undefined : config.startingPlayer;
  const startingPlayer = typeof rule === 'number' ? rule : 0;
  const state: GameState = {
    format: config.format,
    play,
    seed: config.seed,
    rng: config.entropy ? rngFromWords(config.entropy) : seedRng(config.seed),
    counters: initialCounters(),
    defs,
    cards: {},
    objects: {},
    players: [],
    zones: [],
    battlefield: [],
    stack: [],
    turn: {
      number: 0,
      round: 0,
      active: startingPlayer,
      step: 'cleanup',
      priority: null,
      passed: [],
      startingPlayer,
      blockersPending: [],
      attackersDeclared: false,
      combatDamageSubstep: null,
      discardPending: [],
      extraCombats: 0,
    },
    pending: null,
    open: [],
    firstPlayer: null,
    reveals: [],
    over: null,
    mulligan: null,
    handSize: config.handSize ?? 7,
    triggerBatches: [],
    entryChoices: [],
    designations: { monarch: null, initiative: null },
    emblems: [],
    suspended: null,
    resolution: null,
    marks: [],
  };

  const addCard = (seat: Seat, oracleId: OracleId, zone: 'library' | 'command', printId?: PrintId): CardId => {
    if (!defs[oracleId]) throw new Error(`deck references unknown card ${oracleId}`);
    const cardId = state.counters.card++;
    const objectId = state.counters.object++;
    state.cards[cardId] = { cardId, oracleId, owner: seat, isToken: false, ...(printId ? { printId } : {}) };
    state.objects[objectId] = {
      objectId,
      cardId,
      zone,
      controller: seat,
      faceIndex: 0,
      tapped: false,
      summoningSick: false,
      damage: 0,
      deathtouched: false,
      counters: {},
      modifiers: [],
      attacking: null,
      blocked: false,
      blocking: [],
      attachedTo: null,
      enteredTurn: 0,
    };
    state.zones[seat]![zone].push(objectId);
    return cardId;
  };

  config.players.forEach((pc, seat) => {
    const player: PlayerState = {
      seat,
      name: pc.name,
      life: config.startingLife ?? ruleset.startingLife(n),
      startingLife: config.startingLife ?? ruleset.startingLife(n),
      lost: false,
      lostReason: null,
      manualAllowed: pc.manualAllowed ?? true,
      landsPlayedThisTurn: 0,
      commanders: [],
      commanderCasts: {},
      commanderDamage: {},
      drewFromEmpty: false,
      mulligans: 0,
      counters: {},
    };
    const zones: PlayerZones = { library: [], hand: [], graveyard: [], exile: [], command: [] };
    state.players.push(player);
    state.zones.push(zones);
    for (const entry of pc.deck.cards) for (let i = 0; i < entry.count; i++) addCard(seat, entry.oracleId, 'library', entry.printId);
    if (ruleset.usesCommandZone) {
      for (const oracleId of pc.deck.commanders ?? []) player.commanders.push(addCard(seat, oracleId, 'command'));
    }
    shuffleInPlace(state.rng, zones.library);
  });

  const ctx = new Ctx(state);
  ctx.emit({ type: 'gameStarted', players: n, format: config.format });
  startPregame(ctx, rule);
  return { steps: ctx.steps, state: ctx.state, pending: ctx.state.pending };
}

export function apply(state: GameState, action: Action): StepResult {
  if (state.over) return { steps: [], state, pending: null, error: 'game is over' };
  const ctx = new Ctx(state);
  try {
    dispatch(ctx, action);
    pruneMarks(ctx);
    pruneSubjectMemory(ctx);
  } catch (e) {
    return { steps: [], state, pending: state.pending, error: e instanceof Error ? e.message : String(e) };
  }
  return { steps: ctx.steps, state: ctx.state, pending: ctx.state.pending };
}

/** Internal: drive/runGame trip this when they hit maxDecisions (ADR-052). Not a client Action. */
export function tripRunaway(state: GameState, reason: LoopBreakReason = 'drive'): StepResult {
  if (state.over) return { steps: [], state, pending: null, error: 'game is over' };
  if (state.pending?.kind === 'loopBreak') return { steps: [], state, pending: state.pending };
  const ctx = new Ctx(state);
  openLoopBreak(ctx, reason);
  return { steps: ctx.steps, state: ctx.state, pending: ctx.state.pending };
}

function dispatch(ctx: Ctx, action: Action): void {
  const state = ctx.state;
  const player = state.players[action.seat];
  if (!player) throw new Error(`no seat ${action.seat}`);
  if (player.lost) throw new Error('player has lost');

  if (action.type === 'decide') {
    if (state.open.length > 0) {
      // ADR-051 (and table library sessions): several seats may each have their
      // own open request at once — validate against THAT seat's entry, never
      // against the `pending` mirror, so answering out of open[0] order is
      // never a "stale decision".
      const foreign = state.open.find((r) => r.id === action.decisionId && r.seat !== action.seat);
      if (foreign) throw new Error('not your decision');
      const mine = state.open.find((r) => r.seat === action.seat);
      if (!mine || mine.id !== action.decisionId) throw new Error('stale decision');
      handleChoice(ctx, mine, action.choice);
      return;
    }
    const p = state.pending;
    if (!p) throw new Error('no pending decision');
    if (p.id !== action.decisionId) throw new Error('stale decision');
    if (p.seat !== action.seat) throw new Error('not your decision');
    handleChoice(ctx, p, action.choice);
    return;
  }
  if (action.type === 'concede') {
    losePlayer(ctx, action.seat, action.away ? 'away' : 'concede');
    checkStateBasedActions(ctx);
    // Table mode: only the active seat passes the turn — a seat that leaves on its own turn hands it on.
    if (!ctx.state.over && ctx.state.play === 'table' && ctx.state.turn.number > 0 && ctx.state.turn.active === action.seat) passTableTurn(ctx);
    if (!ctx.state.over) reissuePending(ctx);
    return;
  }
  if (action.type === 'declareLoop') {
    if (!player.manualAllowed) throw new Error('manual actions are not allowed for this seat');
    if (state.play === 'table') throw new Error('table mode has no loop shortcut');
    if (!canDeclareLoop(state)) throw new Error('loop shortcut is not available yet');
    openLoopBreak(ctx, 'drive');
    return;
  }
  if (!player.manualAllowed) throw new Error('manual actions are not allowed for this seat');
  // ADR-051: nothing manual during the pregame — a library session or a hand
  // gesture would park the `open`/`pending` mirror invariant mid-roll or
  // mid-mulligan, and another seat's cards are still hidden information.
  if (ctx.state.turn.number === 0) throw new Error('cannot use manual actions before the game begins');
  if (ctx.state.play === 'table' ? SCRIPTED_ONLY.has(action.type) : TABLE_ONLY.has(action.type)) {
    throw new Error(`${action.type} is not available in ${ctx.state.play} mode`);
  }
  if (action.type === 'manual.sequence') {
    runSequence(ctx, action);
    return;
  }
  for (const id of objectsActedOn(action)) assertSees(ctx, action.seat, id);
  assertOwnSide(ctx, action);
  handleManual(ctx, action);
  reissuePending(ctx);
}

/** The most gestures one macro may hold. */
const SEQUENCE_MAX = 60;

/**
 * A table macro: each gesture goes through `dispatch` with its own checks, on
 * the same Ctx — one refused throws and `apply` keeps the state as it was.
 */
function runSequence(ctx: Ctx, action: Extract<Action, { type: 'manual.sequence' }>): void {
  const { actions } = action;
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > SEQUENCE_MAX) throw new Error(`a macro holds 1 to ${SEQUENCE_MAX} actions`);
  for (const a of actions) {
    if (a.seat !== action.seat) throw new Error('a macro acts for its own seat only');
    if (typeof a.type !== 'string' || !a.type.startsWith('manual.') || a.type === 'manual.sequence') throw new Error('a macro holds manual gestures only');
  }
  const label = typeof action.label === 'string' ? action.label.trim().slice(0, 60) : '';
  ctx.emit({ type: 'macroUsed', seat: action.seat, label });
  for (const a of actions) dispatch(ctx, a);
}

/**
 * You only act on what you see: a gesture on a card hidden from its author —
 * another seat's hand, a library card outside your session, someone else's
 * face-down exile — is refused, as `project` would never have shown it. A
 * missing object passes, so each gesture keeps its own "gone" answer.
 */
function assertSees(ctx: Ctx, seat: Seat, objectId: ObjectId): void {
  const o = ctx.obj(objectId);
  // a face-down permanent is still on the table to attach to or aim at — only its face is hidden
  if (o && o.zone !== 'battlefield' && !seesObject(ctx.state, objectId, seat)) throw new Error('cannot act on a card you cannot see');
}

/** The objects a manual gesture touches. Moves check each card in `moveCardManually`, so a batch refuses one card at a time. */
function objectsActedOn(action: Action): ObjectId[] {
  switch (action.type) {
    case 'manual.produceMana':
    case 'manual.setCounters':
    case 'manual.adjustCounters':
    case 'manual.setPowerToughness':
    case 'manual.tap':
    case 'manual.addModifier':
    case 'manual.removeModifier':
    case 'manual.transform':
    case 'manual.setController':
    case 'manual.turnFaceUp':
    case 'manual.copyToken':
    case 'manual.grantPlay':
      return [action.objectId];
    case 'manual.stackNote':
      return action.sourceObjectId === undefined ? [] : [action.sourceObjectId];
    case 'manual.attach':
      return action.to === null ? [action.objectId] : [action.objectId, action.to];
    case 'manual.reveal':
    case 'manual.reorderPermanents':
      return Array.isArray(action.objectIds) ? action.objectIds : [];
    default:
      return [];
  }
}

/**
 * Table mode: a seat handles only its own side (`handlerOf`). Another seat's
 * card is reached through your own: attach yours to it, give yours away, copy
 * it as your token, point an arrow at it. Life, player counters, commander
 * damage and designations stay open — the table settles them by voice. The
 * scripted game keeps every card reachable: a bot never executes cardboard.
 */
function assertOwnSide(ctx: Ctx, action: Action): void {
  if (ctx.state.play !== 'table') return;
  const seat = action.seat;
  for (const id of objectsHandled(action)) assertHandles(ctx, seat, id);
  switch (action.type) {
    case 'manual.untapAll':
    case 'manual.mill':
    case 'manual.draw':
    case 'manual.shuffle':
      if (action.player !== seat) throw new Error("cannot act on another player's cards");
      return;
    case 'manual.counter': {
      const item = ctx.state.stack.find((s) => s.stackId === action.stackId);
      if (item && item.controller !== seat) throw new Error("cannot act on another player's cards");
      return;
    }
  }
}

/** Table mode: refuses a card whose handler is another seat. A missing object passes, so each gesture keeps its own "gone" answer. */
function assertHandles(ctx: Ctx, seat: Seat, objectId: ObjectId): void {
  if (ctx.state.play !== 'table') return;
  const o = ctx.obj(objectId);
  if (o && handlerOf({ zone: o.zone, controller: o.controller, owner: ctx.state.cards[o.cardId]!.owner }) !== seat) {
    throw new Error("cannot act on another player's cards");
  }
}

/** The objects a manual gesture changes — an attach host and a copied card are only aimed at. */
function objectsHandled(action: Action): ObjectId[] {
  switch (action.type) {
    case 'manual.copyToken':
    case 'manual.stackNote':
      return [];
    case 'manual.attach':
      return [action.objectId];
    default:
      return objectsActedOn(action);
  }
}

/** The longest text a stack note holds. */
const STACK_NOTE_MAX = 200;

/** Gestures that only make sense at a table without priority, payment or combat. */
const TABLE_ONLY: ReadonlySet<Action['type']> = new Set([
  'manual.setStep',
  'manual.passTurn',
  'manual.startTurn',
  'manual.returnCommander',
  'manual.adjustCommanderDamage',
  'manual.addMarks',
  'manual.removeMarks',
  'manual.clearMarks',
  'manual.reorderStack',
  'manual.stackNote',
  'manual.turnFaceUp',
]);
/** Gestures that only serve the scripted engine — payment, priority windows, combat steps. */
const SCRIPTED_ONLY: ReadonlySet<Action['type']> = new Set(['manual.addMana', 'manual.produceMana', 'manual.addCombat', 'manual.grantPlay']);

/** The five basic land types and the mana each makes — the printed type line, not a script. */
const BASIC_LAND_MANA: Record<string, string> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/** Table mode: tapping a land with exactly one basic land type printed adds one to that mana counter. */
function trackTappedMana(ctx: Ctx, objectId: ObjectId): void {
  const o = ctx.obj(objectId);
  if (!o || o.zone !== 'battlefield') return;
  const face = faceOf(ctx.state, o);
  if (!face.types.includes('Land')) return;
  const basics = face.subtypes.filter((t) => t in BASIC_LAND_MANA);
  if (basics.length !== 1) return;
  const counter = `mana:${BASIC_LAND_MANA[basics[0]!]}`;
  const total = (ctx.state.players[o.controller]!.counters[counter] ?? 0) + 1;
  ctx.emit({ type: 'playerCounterChanged', seat: o.controller, counter, delta: 1, total }, (d) => {
    d.players[o.controller]!.counters[counter] = total;
  });
}

/**
 * Table mode: your own commander leaving the command zone for the stack or the
 * battlefield is a cast as far as the tax goes (CR 903.8), counted per
 * commander. The scripted game counts real casts only; a hand-moved commander
 * there never paid. At the table no other seat moves it (`assertOwnSide`).
 */
function taxCommanderLeaving(ctx: Ctx, seat: Seat, cardId: CardId): void {
  if (ctx.state.play !== 'table') return;
  const p = ctx.state.players[seat]!;
  if (ctx.state.cards[cardId]!.owner !== seat || !p.commanders.includes(cardId)) return;
  const count = (p.commanderCasts[cardId] ?? 0) + 1;
  ctx.emit({ type: 'commanderCastsChanged', seat, cardId, count, reason: 'leftCommandZone' }, (d) => {
    d.players[seat]!.commanderCasts[cardId] = count;
  });
}

function moveCardManually(ctx: Ctx, action: Extract<Action, { type: 'manual.moveCard' }>): ObjectId {
  const o = ctx.obj(action.objectId);
  if (!o) throw new Error('no such object');
  assertSees(ctx, action.seat, action.objectId);
  assertHandles(ctx, action.seat, action.objectId);
  const from = o.zone;
  // ADR-027: in the scripted game the stack is the engine's alone.
  if ((from === 'stack' || action.to === 'stack') && ctx.state.play !== 'table') throw new Error('cannot move a spell off the stack manually');
  if (from === 'stack' && action.to === 'stack') throw new Error('already on the stack');
  const owner = ctx.state.cards[o.cardId]!.owner;
  if (action.faceDown && action.to !== 'exile' && !(action.to === 'battlefield' && ctx.state.play === 'table')) {
    throw new Error('only exile, or the battlefield at the table, can hold a face-down card');
  }
  const faceIndex = action.faceIndex ?? 0;
  if (faceIndex !== 0) {
    const def = ctx.state.defs[ctx.state.cards[o.cardId]!.oracleId];
    if (faceIndex !== 1 || !def || def.faces.length < 2 || (def.layout !== 'transform' && def.layout !== 'modal_dfc')) {
      throw new Error('only a double-faced card enters with its other face');
    }
    if (action.to !== 'battlefield') throw new Error('only the battlefield takes a card by its other face');
    if (action.faceDown) throw new Error('a face-down card shows no face');
  }
  if (action.exiledBy !== undefined) {
    if (action.to !== 'exile' || !action.faceDown) throw new Error('only a face-down exile is exiled by someone');
    if (!ctx.state.players[action.exiledBy]) throw new Error('no such player');
  }
  // CR 708.9: a face-down permanent leaving the battlefield is revealed — shown
  // to everyone before it lands where they could not see it
  if (from === 'battlefield' && o.faceDown && (action.to === 'hand' || action.to === 'library' || (action.to === 'exile' && action.faceDown))) {
    grantReveal(ctx, o.controller, [action.objectId], 'all', null);
  }
  if (from === 'stack') {
    // the item comes off as it is — nothing resolves; a note naming the card stays
    ctx.set((d) => {
      d.stack = d.stack.filter((s) => s.kind === 'note' || s.objectId !== action.objectId);
    });
  }
  const newId = moveCard(ctx, action.objectId, action.to, 'manual', {
    controller: action.to === 'battlefield' || action.to === 'stack' ? action.seat : owner,
    position: action.position,
    manual: true,
    ...(action.faceDown ? { faceDown: true, exiledBy: action.exiledBy ?? action.seat } : {}),
    ...(faceIndex ? { faceIndex } : {}),
  });
  if (from === 'command' && (action.to === 'stack' || action.to === 'battlefield')) taxCommanderLeaving(ctx, action.seat, o.cardId);
  if (action.to !== 'stack') return newId;
  // An opaque item on top, so the table sees the order; the engine never resolves it.
  const ch = computeCharacteristics(ctx.state, ctx.obj(newId)!);
  ctx.set((d) => {
    d.stack.push({
      stackId: d.counters.stackItem++,
      kind: 'spell',
      controller: action.seat,
      name: ch.name,
      description: '',
      objectId: newId,
      cardId: o.cardId,
      scripted: false,
      permanent: ch.isPermanent,
      effect: null,
      targetSpecs: [],
      targets: [],
      x: 0,
      castFrom: from,
    });
  });
  return newId;
}

/**
 * `manual.moveCard` per object, each one all-or-nothing: a refused move rolls
 * back to just before it and the rest go on. The list is in the table's
 * order, first on top — so a library top or the stack, which stack each new
 * card above the last, is filled from the end.
 */
function moveCardsManually(ctx: Ctx, action: Extract<Action, { type: 'manual.moveCards' }>): void {
  const ids = action.objectIds;
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('no cards to move');
  if (new Set(ids).size !== ids.length) throw new Error('the same card twice');
  const stacksUp = action.to === 'stack' || (action.to === 'library' && action.position !== 'bottom');
  const moved: { from: ObjectId; to: ObjectId }[] = [];
  const failed: { objectId: ObjectId; reason: string }[] = [];
  for (const objectId of stacksUp ? [...ids].reverse() : ids) {
    const o = ctx.obj(objectId);
    if (!o) {
      failed.push({ objectId, reason: 'gone' });
      continue;
    }
    if (o.zone === action.to) {
      failed.push({ objectId, reason: 'alreadyThere' });
      continue;
    }
    const before = ctx.state;
    const steps = ctx.steps.length;
    try {
      const to = moveCardManually(ctx, { type: 'manual.moveCard', seat: action.seat, objectId, to: action.to, position: action.position, faceDown: action.faceDown, faceIndex: action.faceIndex, exiledBy: action.exiledBy });
      moved.push({ from: objectId, to });
    } catch (e) {
      ctx.state = before;
      ctx.steps.length = steps;
      failed.push({ objectId, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  if (stacksUp) {
    moved.reverse();
    failed.reverse();
  }
  ctx.emit({ type: 'cardsMovedBatch', seat: action.seat, to: action.to, moved, failed });
}

function handleChoice(ctx: Ctx, pending: DecisionRequest, choice: Choice): void {
  const seat = pending.seat;
  switch (pending.kind) {
    case 'startingRoll':
      if (choice.kind !== 'startingRoll') throw new Error('expected a startingRoll choice');
      return decideStartingRoll(ctx, seat);
    case 'priority': {
      if (choice.kind === 'pass') return onPass(ctx, seat);
      if (choice.kind === 'playLand') {
        const face = choice.faceIndex ?? 0;
        if (!pending.options.some((o) => o.kind === 'playLand' && o.objectId === choice.objectId && (o.faceIndex ?? 0) === face)) throw new Error('cannot play that land');
        return playLand(ctx, seat, choice.objectId, face);
      }
      if (choice.kind === 'cast') {
        const opt = pending.options.find((o) => o.kind === 'cast' && o.objectId === choice.objectId);
        if (!opt || opt.kind !== 'cast') throw new Error('cannot cast that');
        return beginCast(ctx, seat, opt, choice.pay);
      }
      if (choice.kind === 'activate') {
        const opt = pending.options.find(
          (o) => o.kind === 'activate' && o.objectId === choice.objectId && o.abilityIndex === choice.abilityIndex,
        );
        if (!opt || opt.kind !== 'activate') throw new Error('cannot activate that');
        return beginActivate(ctx, seat, opt, choice.pay);
      }
      throw new Error(`choice ${choice.kind} not valid for priority`);
    }
    case 'targets': {
      const c = pending.context;
      if (choice.kind === 'cancel') {
        if (c.kind === 'trigger') throw new Error('a triggered ability with a legal target must be put on the stack');
        return cancelCast(ctx);
      }
      if (choice.kind !== 'targets') throw new Error('expected targets');
      validateTargets(ctx, pending.legal, choice.targets);
      const specs = pending.specs;
      ctx.set((d) => {
        d.pending = null;
      });
      if (c.kind === 'cast') return finishCast(ctx, seat, c.objectId, c.fromZone, choice.targets, c.x, c.pay, {}, c.modes);
      if (c.kind === 'activate') return finishActivate(ctx, seat, c.objectId, c.abilityIndex, choice.targets, c.x, c.pay);
      return finishTrigger(ctx, c, specs, choice.targets);
    }
    case 'payment': {
      if (choice.kind === 'cancel') return cancelCast(ctx);
      if (choice.kind !== 'payment') throw new Error('expected payment');
      const c = pending.context;
      ctx.set((d) => {
        d.pending = null;
      });
      return c.kind === 'cast'
        ? finishCast(ctx, seat, c.objectId, c.fromZone, c.targets, c.x, { exact: choice.sources }, c.picks, c.modes)
        : finishActivate(ctx, seat, c.objectId, c.abilityIndex, c.targets, c.x, { exact: choice.sources }, c.picks);
    }
    case 'chooseX': {
      if (choice.kind === 'cancel') return cancelCast(ctx);
      if (choice.kind !== 'chooseX') throw new Error('expected an X choice');
      // ADR-003: the engine enumerated every payable value; anything outside it is illegal.
      if (!pending.options.includes(choice.x)) throw new Error(`cannot pay ${choice.x} for X`);
      const c = pending.context;
      ctx.set((d) => {
        d.pending = null;
      });
      return c.kind === 'cast'
        ? chooseCastTargets(ctx, seat, c.objectId, c.fromZone, choice.x, c.pay, c.modes)
        : chooseActivateTargets(ctx, seat, c.objectId, c.abilityIndex, choice.x, c.pay);
    }
    case 'chooseModes': {
      if (choice.kind === 'cancel') return cancelCast(ctx);
      if (choice.kind !== 'chooseModes') throw new Error('expected a modes choice');
      // ADR-003/ADR-042: only the enumerated, legal modes — anything else leaves the state untouched
      validateModes(pending, choice.modes);
      const c = pending.context;
      const modes = [...choice.modes];
      ctx.set((d) => {
        d.pending = null;
      });
      return chooseCastX(ctx, seat, c.objectId, c.fromZone, c.pay, modes);
    }
    case 'attackers':
      if (choice.kind !== 'attackers') throw new Error('expected attackers');
      return declareAttackers(ctx, seat, choice.attackers);
    case 'blockers':
      if (choice.kind !== 'blockers') throw new Error('expected blockers');
      return declareBlockers(ctx, seat, choice.blockers);
    case 'mulligan':
      if (choice.kind !== 'mulligan') throw new Error('expected a mulligan decision');
      return decideMulligan(ctx, seat, choice.keep);
    case 'bottom':
      if (choice.kind !== 'bottom') throw new Error('expected a bottom choice');
      return chooseBottom(ctx, seat, choice.objectIds);
    case 'order':
      if (choice.kind === 'cancel') throw new Error('two or more of your own triggers fired at once — you must order them');
      if (choice.kind !== 'order') throw new Error('expected an order choice');
      return finishOrder(ctx, choice.order);
    case 'discard':
      if (choice.kind === 'cancel') throw new Error('your hand is over the limit — you must discard');
      if (choice.kind !== 'discard') throw new Error('expected a discard choice');
      return declareDiscard(ctx, seat, choice.objectIds);
    case 'enterUntapped':
      if (choice.kind !== 'enterUntapped') throw new Error('expected an enterUntapped choice');
      return finishEnterUntapped(ctx, pending, choice);
    case 'librarySearch': {
      if (choice.kind === 'cancel') {
        // a hand search closes untouched: nothing taken, no shuffle
        if (pending.origin === 'effect') throw new Error('an effect search must be completed');
        closeSession(ctx, pending);
        resumeSuspended(ctx);
        ctx.emit({ type: 'libraryClosed', seat: pending.seat, player: pending.player, cancelled: true });
        return;
      }
      if (choice.kind !== 'librarySearch') throw new Error('expected a librarySearch choice');
      const moved = finishSearch(ctx, pending, choice);
      return pending.origin === 'effect' ? resumeResolution(ctx, moved) : resumeSuspended(ctx);
    }
    case 'arrangeTop': {
      if (choice.kind === 'cancel') {
        if (pending.origin !== 'manual' || !pending.manualLook) throw new Error('an effect look must be completed');
        closeSession(ctx, pending);
        resumeSuspended(ctx);
        ctx.emit({ type: 'libraryClosed', seat: pending.seat, player: pending.player, cancelled: true });
        return;
      }
      if (choice.kind !== 'arrangeTop') throw new Error('expected an arrangeTop choice');
      const moved = finishArrange(ctx, pending, choice);
      if (pending.origin === 'effect') return resumeResolution(ctx, moved);
      resumeSuspended(ctx);
      if (pending.manualLook) ctx.emit({ type: 'libraryClosed', seat: pending.seat, player: pending.player, cancelled: false });
      return;
    }
    case 'chooseObjects': {
      const c = pending.forCost;
      if (c) {
        if (choice.kind === 'cancel') return cancelCast(ctx);
        if (choice.kind !== 'chooseObjects') throw new Error('expected a chooseObjects choice');
        const ids = choice.objectIds;
        if (ids.length !== pending.min || new Set(ids).size !== ids.length || !ids.every((id) => pending.candidates.includes(id))) throw new Error('choose exactly the required objects');
        ctx.set((d) => {
          d.pending = null;
        });
        const picks = { ...c.picks, [pending.purpose]: ids };
        return c.kind === 'cast'
          ? finishCast(ctx, seat, c.objectId, c.fromZone, c.targets, c.x, c.pay, picks, c.modes)
          : finishActivate(ctx, seat, c.objectId, c.abilityIndex, c.targets, c.x, c.pay, picks);
      }
      if (choice.kind !== 'chooseObjects') throw new Error('expected a chooseObjects choice');
      answerChooseObjects(ctx, pending, choice);
      return resumeResolution(ctx);
    }
    case 'optional':
      if (choice.kind !== 'optional') throw new Error('expected an optional choice');
      answerOptional(ctx, pending, choice.accept);
      return resumeResolution(ctx);
    case 'resolveUnscripted':
      if (choice.kind === 'cancel') throw new Error('the spell already resolved — finish executing its effect');
      if (choice.kind !== 'done') throw new Error('expected done');
      ctx.set((d) => {
        d.pending = null;
      });
      return requestPriority(ctx);
    case 'loopBreak':
      if (choice.kind === 'cancel') throw new Error('a loop break must be answered');
      if (choice.kind !== 'loopBreak') throw new Error('expected a loopBreak choice');
      return finishLoopBreak(ctx, choice.result);
  }
}

function handleManual(ctx: Ctx, action: Action): void {
  switch (action.type) {
    case 'manual.moveCard':
      moveCardManually(ctx, action);
      return;
    case 'manual.moveCards':
      moveCardsManually(ctx, action);
      return;
    case 'manual.adjustLife':
      if (!Number.isSafeInteger(action.delta)) throw new Error('life delta must be an integer');
      changeLife(ctx, action.player, action.delta, 'manual');
      return;
    case 'manual.setLife': {
      if (!Number.isSafeInteger(action.life)) throw new Error('life must be an integer');
      const p = ctx.state.players[action.player];
      if (!p || p.lost) throw new Error('no such player');
      changeLife(ctx, action.player, action.life - p.life, 'manual');
      return;
    }
    case 'manual.addMana': {
      if (!ctx.state.players[action.player] || ctx.state.players[action.player]!.lost) throw new Error('no such player');
      if (!(MANA_TYPES as readonly string[]).includes(action.pip)) throw new Error('unknown mana type');
      if (action.delta !== 1 && action.delta !== -1) throw new Error('delta must be ±1');
      changeMana(ctx, action.player, action.pip, action.delta);
      return;
    }
    case 'manual.setMana': {
      const p = ctx.state.players[action.player];
      if (!p || p.lost) throw new Error('no such player');
      if (!(MANA_TYPES as readonly string[]).includes(action.pip)) throw new Error('unknown mana type');
      if (!Number.isSafeInteger(action.count) || action.count < 0) throw new Error('mana count must be a non-negative integer');
      if (ctx.state.play === 'table') setPlayerCounter(ctx, action.player, `mana:${action.pip}`, action.count);
      else changeMana(ctx, action.player, action.pip, action.count - (p.mana?.[action.pip] ?? 0));
      return;
    }
    case 'manual.produceMana': {
      const src = manaSources(ctx.state, action.seat).find((s) => s.objectId === action.objectId);
      if (!src) throw new Error('cannot produce mana from that');
      if (src.debt) throw new Error('cannot produce from a source with a mana cost');
      if (action.pips.length !== src.mana.length) throw new Error('wrong number of mana pips');
      for (let i = 0; i < action.pips.length; i++) {
        if (!src.mana[i]!.includes(action.pips[i]!)) throw new Error('illegal mana type for that source');
      }
      // Use the chosen pips, not just the presence of a painful alternative.
      // Decide before tapping, while this source is still available to the planner.
      const produced = parseManaCost(action.pips.map(pip => `{${pip}}`).join(''));
      const sideEffects = manaSideEffects(ctx.state, action.seat, produced, [action.objectId]);
      tapObject(ctx, action.objectId, true, true);
      for (const pip of action.pips) changeMana(ctx, action.seat, pip, 1);
      runManaSideEffects(ctx, action.seat, sideEffects);
      if (src.sacrifice) putInGraveyardOrCommandZone(ctx, action.objectId, 'sacrifice');
      return;
    }
    case 'manual.setCounters': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      if (!Number.isSafeInteger(action.count) || action.count < 0) throw new Error('counter count must be a non-negative integer');
      if (typeof action.counter !== 'string' || !action.counter.trim()) throw new Error('a counter needs a name');
      const counter = o.counters[action.counter] !== undefined ? action.counter : normalizeCounterName(action.counter);
      addCounters(ctx, action.objectId, counter, action.count - (o.counters[counter] ?? 0), true);
      return;
    }
    case 'manual.setPowerToughness': {
      const o = ctx.obj(action.objectId);
      if (!o || o.zone !== 'battlefield') throw new Error('no such permanent');
      if ((action.power === undefined && action.toughness === undefined) ||
          (action.power !== undefined && !Number.isSafeInteger(action.power)) ||
          (action.toughness !== undefined && !Number.isSafeInteger(action.toughness))) throw new Error('power and toughness must be integers');
      // any permanent: a noncreature is measured against its latent P/T
      const current = latentPowerToughness(ctx.state, o);
      const power = (action.power ?? current.power) - current.power;
      const toughness = (action.toughness ?? current.toughness) - current.toughness;
      if (!power && !toughness) return;
      // one standing correction per permanent: a new edit folds into it, so the
      // card never piles up a modifier per typed value
      const prior = o.modifiers.find((m) => m.source === 'manual' && m.until === null && m.note === PT_CORRECTION);
      const total = { power: (prior?.power ?? 0) + power, toughness: (prior?.toughness ?? 0) + toughness };
      if (prior) removeModifier(ctx, action.objectId, prior.id);
      if (total.power || total.toughness) addModifier(ctx, action.objectId, { source: 'manual', ...total, until: null, note: PT_CORRECTION });
      return;
    }
    case 'manual.adjustCounters': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      if (!Number.isInteger(action.delta)) throw new Error('delta must be an integer');
      if (typeof action.counter !== 'string' || !action.counter) throw new Error('a counter needs a name');
      const counter = o.counters[action.counter] !== undefined ? action.counter : normalizeCounterName(action.counter);
      const before = o.counters[counter] ?? 0;
      const total = Math.max(0, before + action.delta);
      if (total !== before) addCounters(ctx, action.objectId, counter, total - before, true);
      return;
    }
    case 'manual.tap': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      const tapping = action.tapped && !o.tapped;
      tapObject(ctx, action.objectId, action.tapped, true);
      if (tapping && ctx.state.play === 'table') trackTappedMana(ctx, action.objectId);
      return;
    }
    case 'manual.addModifier':
      if (!addModifier(ctx, action.objectId, { ...action.modifier, source: 'manual' })) throw new Error('no such object');
      return;
    case 'manual.removeModifier':
      removeModifier(ctx, action.objectId, action.modifierId);
      return;
    case 'manual.reveal': {
      for (const id of action.objectIds) if (!ctx.obj(id)) throw new Error(`no such object ${id}`);
      assertRevealTo(ctx, action.to);
      if (action.until !== 'endOfTurn' && action.until !== null) throw new Error("a reveal lasts until 'endOfTurn' or null");
      grantReveal(ctx, action.seat, action.objectIds, action.to, action.until);
      return;
    }
    case 'manual.createToken': {
      const count = action.count ?? 1;
      if (!Number.isInteger(count) || count < 1 || count > 99) throw new Error('create 1 to 99 tokens');
      const controller = action.controller ?? action.seat;
      const player = ctx.state.players[controller];
      if (!player) throw new Error('no such player');
      if (player.lost) throw new Error('that player has already lost');
      const entryState = ctx.state;
      for (let i = 0; i < count; i++) createToken(ctx, controller, action.token, entryState);
      return;
    }
    case 'manual.counter': {
      const item = ctx.state.stack.find((s) => s.stackId === action.stackId);
      if (!item) throw new Error('no such stack item');
      if (item.kind === 'note') {
        ctx.emit({ type: 'stackNoteRemoved', seat: action.seat, stackId: item.stackId, text: item.name }, (d) => {
          d.stack = d.stack.filter((s) => s.stackId !== item.stackId);
        });
        return;
      }
      const to = action.to ?? 'graveyard';
      ctx.emit({ type: 'spellCountered', stackId: item.stackId, name: item.name, controller: item.controller, to }, (d) => {
        d.stack = d.stack.filter((s) => s.stackId !== action.stackId);
        d.turn.passed = [];
      });
      if (item.kind === 'spell' && item.objectId !== null && ctx.obj(item.objectId)) {
        if (isCommanderCard(ctx.state, item.cardId!)) putInGraveyardOrCommandZone(ctx, item.objectId, 'counter');
        else moveCard(ctx, item.objectId, to, 'counter');
      }
      return;
    }
    case 'manual.attach': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      if (o.zone !== 'battlefield') throw new Error('only a battlefield permanent can attach');
      if (action.to !== null) {
        if (action.to === action.objectId) throw new Error('cannot attach to itself');
        const host = ctx.obj(action.to);
        if (!host || host.zone !== 'battlefield') throw new Error('attach host must be on the battlefield');
        if (attachmentWouldCycle(action.objectId, action.to, (id) => ctx.obj(id))) throw new Error('attachment would create a cycle');
      }
      ctx.emit({ type: 'attached', objectId: action.objectId, to: action.to }, (d) => {
        d.objects[action.objectId]!.attachedTo = action.to;
      });
      return;
    }
    case 'manual.transform': {
      const o = ctx.obj(action.objectId);
      if (!o || o.zone !== 'battlefield') throw new Error('only a permanent on the battlefield can transform');
      if (o.faceDown) throw new Error('turn it face up first');
      const def = ctx.state.defs[ctx.state.cards[o.cardId]!.oracleId];
      if (!def || def.faces.length < 2) throw new Error('only a double-faced card can transform');
      const faceIndex = o.faceIndex === 0 ? 1 : 0;
      ctx.emit({ type: 'transformed', objectId: action.objectId, faceIndex, name: def.faces[faceIndex]!.name }, (d) => {
        d.objects[action.objectId]!.faceIndex = faceIndex;
      });
      return;
    }
    case 'manual.setController': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      if (o.zone !== 'battlefield') throw new Error('only a battlefield permanent can change controller');
      if (!ctx.state.players[action.controller] || ctx.state.players[action.controller]!.lost) throw new Error('no such player');
      if (o.controller === action.controller) return;
      ctx.emit({ type: 'controllerChanged', objectId: action.objectId, controller: action.controller }, (d) => {
        d.objects[action.objectId]!.controller = action.controller;
      });
      return;
    }
    case 'manual.turnFaceUp': {
      const o = ctx.obj(action.objectId);
      if (!o || o.zone !== 'battlefield') throw new Error('only a permanent on the battlefield turns face up');
      if (!o.faceDown) throw new Error('already face up');
      const def = ctx.state.defs[ctx.state.cards[o.cardId]!.oracleId]!;
      ctx.emit({ type: 'turnedFaceUp', seat: action.seat, objectId: action.objectId, cardId: o.cardId, name: (def.faces[o.faceIndex] ?? def.faces[0])!.name }, (d) => {
        delete d.objects[action.objectId]!.faceDown;
      });
      return;
    }
    case 'manual.mill':
      if (action.count < 1) throw new Error('mill count must be at least 1');
      millCards(ctx, action.player, action.count);
      return;
    case 'manual.draw':
      if (action.count < 1) throw new Error('draw count must be at least 1');
      drawCards(ctx, action.player, action.count);
      return;
    case 'manual.shuffle':
      if (!ctx.state.players[action.player]) throw new Error('no such player');
      shuffleLibrary(ctx, action.player);
      return;
    case 'manual.searchLibrary':
      openManualSearch(ctx, action.seat, action.player);
      return;
    case 'manual.lookTop':
      openManualLookTop(ctx, action.seat, action.count, action.player);
      return;
    case 'manual.lookLibrary':
      openManualLookLibrary(ctx, action.seat, action.player);
      return;
    case 'manual.revealTop': {
      if (!Number.isInteger(action.count) || action.count < 1) throw new Error('reveal one card or more');
      const ids = ctx.state.zones[action.seat]!.library.slice(0, action.count);
      if (ids.length) grantReveal(ctx, action.seat, ids, 'all');
      return;
    }
    case 'manual.revealHand': {
      assertRevealTo(ctx, action.to);
      const ids = ctx.state.zones[action.seat]!.hand;
      if (ids.length) grantReveal(ctx, action.seat, [...ids], action.to);
      return;
    }
    case 'manual.setPlayerCounter': {
      if (!ctx.state.players[action.player]) throw new Error('no such player');
      if (!Number.isInteger(action.count) || action.count < 0) throw new Error('a counter count is a non-negative integer');
      assertCounterName(action.counter);
      setPlayerCounter(ctx, action.player, action.counter, action.count);
      return;
    }
    case 'manual.adjustPlayerCounter': {
      const p = ctx.state.players[action.player];
      if (!p) throw new Error('no such player');
      if (!Number.isInteger(action.delta)) throw new Error('a counter delta is an integer');
      assertCounterName(action.counter);
      setPlayerCounter(ctx, action.player, action.counter, Math.max(0, (p.counters[action.counter] ?? 0) + action.delta));
      return;
    }
    case 'manual.setCommanderCasts': {
      const p = ctx.state.players[action.seat]!;
      if (!p.commanders.includes(action.cardId)) throw new Error('not one of your commanders');
      if (!Number.isInteger(action.count) || action.count < 0) throw new Error('a cast count is a non-negative integer');
      if ((p.commanderCasts[action.cardId] ?? 0) === action.count) return;
      ctx.emit({ type: 'commanderCastsChanged', seat: action.seat, cardId: action.cardId, count: action.count }, (d) => {
        const casts = d.players[action.seat]!.commanderCasts;
        if (action.count === 0) delete casts[action.cardId];
        else casts[action.cardId] = action.count;
      });
      return;
    }
    case 'manual.setDesignation': {
      if (action.player !== null && (!ctx.state.players[action.player] || ctx.state.players[action.player]!.lost)) throw new Error('no such player');
      if (ctx.state.designations[action.designation] === action.player) return;
      ctx.emit({ type: 'designationChanged', designation: action.designation, seat: action.player }, (d) => {
        d.designations[action.designation] = action.player;
      });
      return;
    }
    case 'manual.roll': {
      if (!Number.isInteger(action.sides) || action.sides < 2 || action.sides > 1000) throw new Error('a die has 2 to 1000 sides');
      let result = 0;
      ctx.set((d) => {
        result = 1 + nextInt(d.rng, action.sides);
      });
      ctx.emit({ type: 'dieRolled', seat: action.seat, sides: action.sides, result });
      return;
    }
    case 'manual.copyToken': {
      const o = ctx.obj(action.objectId);
      if (!o || o.zone === 'library' || o.zone === 'stack') throw new Error('can only copy a card you can see');
      // the copy would carry the face's name and art (`copySpec`)
      if (o.faceDown && o.zone === 'battlefield') throw new Error('cannot copy a face-down permanent');
      const count = action.count ?? 1;
      if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('copy 1 to 20 times');
      const spec = copySpec(ctx.state, o, action.overrides ?? {});
      const entryState = ctx.state;
      for (let i = 0; i < count; i++) createToken(ctx, action.controller ?? action.seat, spec, entryState);
      return;
    }
    case 'manual.grantPlay': {
      const o = ctx.obj(action.objectId);
      if (!o || (o.zone !== 'exile' && o.zone !== 'graveyard')) throw new Error('only a card in exile or a graveyard can be granted to play');
      if (action.to !== null && !ctx.state.players[action.to]) throw new Error('no such player');
      const turn = ctx.state.turn.number;
      ctx.emit({ type: 'playPermissionChanged', objectId: action.objectId, seat: action.to, until: action.until }, (d) => {
        const obj = d.objects[action.objectId]!;
        if (action.to === null) delete obj.mayPlay;
        else obj.mayPlay = { seat: action.to, until: action.until, grantedTurn: turn };
      });
      return;
    }
    case 'manual.untapAll':
      for (const id of [...ctx.state.battlefield]) {
        const o = ctx.obj(id);
        if (o && o.controller === action.player && o.tapped) tapObject(ctx, id, false, true);
      }
      return;
    case 'manual.addCombat':
      ctx.emit({ type: 'combatAdded', seat: action.seat, extraCombats: ctx.state.turn.extraCombats + 1 }, (d) => {
        d.turn.extraCombats++;
      });
      return;
    case 'manual.createEmblem': {
      // A hand-made emblem is a card on the table, so it can carry counters (The Ring's level).
      // Scripted emblems (`createEmblem`) stay in the command zone, where their triggers work.
      const name = action.name.trim();
      if (!name) throw new Error('an emblem needs a name');
      const controller = action.controller ?? action.seat;
      if (!ctx.state.players[controller] || ctx.state.players[controller]!.lost) throw new Error('no such player');
      const text = action.text.trim();
      createToken(ctx, controller, {
        name,
        colors: [],
        types: [],
        subtypes: [],
        keywords: [],
        emblem: true,
        ...(text ? { text } : {}),
        ...(action.artId ? { artId: action.artId } : {}),
      });
      return;
    }
    case 'manual.removeEmblem':
      if (!ctx.state.emblems.some((e) => e.id === action.emblemId)) throw new Error('no such emblem');
      ctx.emit({ type: 'emblemRemoved', emblemId: action.emblemId }, (d) => {
        d.emblems = d.emblems.filter((e) => e.id !== action.emblemId);
      });
      return;
    case 'manual.setStep':
      if (action.seat !== ctx.state.turn.active) throw new Error('only the active player moves the phase');
      if (!TABLE_STEPS.includes(action.step)) throw new Error(`unknown step ${String(action.step)}`);
      if (ctx.state.turn.step === action.step) return;
      enterStep(ctx, action.step);
      return;
    case 'manual.passTurn':
      if (action.seat !== ctx.state.turn.active) throw new Error('only the active player passes the turn');
      passTableTurn(ctx);
      return;
    case 'manual.returnCommander': {
      const p = ctx.state.players[action.seat]!;
      if (!p.commanders.includes(action.cardId) || ctx.state.cards[action.cardId]!.owner !== action.seat) throw new Error('not one of your commanders');
      const objectId = Object.values(ctx.state.objects).find((o) => o.cardId === action.cardId)?.objectId;
      if (objectId === undefined) throw new Error('no such object');
      const from = ctx.obj(objectId)!.zone;
      if (from === 'command') throw new Error('already in the command zone');
      if (from === 'stack') ctx.set((d) => {
        d.stack = d.stack.filter((s) => s.kind === 'note' || s.objectId !== objectId);
      });
      moveCard(ctx, objectId, 'command', 'commanderReturn', { manual: true });
      return;
    }
    case 'manual.startTurn': {
      if (action.seat !== ctx.state.turn.active) throw new Error('only the active player starts the turn');
      if (!['untap', 'upkeep', 'draw'].includes(ctx.state.turn.step)) throw new Error('the turn has already started');
      let untapped = 0;
      for (const id of [...ctx.state.battlefield]) {
        const o = ctx.obj(id);
        if (!o || o.controller !== action.seat || !o.tapped) continue;
        if (o.modifiers.some((m) => m.flags?.includes('doesntUntap'))) continue;
        tapObject(ctx, id, false);
        if (!ctx.obj(id)!.tapped) untapped++;
      }
      const skip = ctx.state.turn.number === 1 && getRuleset(ctx.state.format).skipFirstDraw(ctx.state.players.length);
      const hand = ctx.state.zones[action.seat]!.hand.length;
      if (!skip) drawCards(ctx, action.seat, 1);
      const drew = ctx.state.zones[action.seat]!.hand.length - hand;
      enterStep(ctx, 'main1');
      ctx.emit({ type: 'turnStarted', seat: action.seat, untapped, drew });
      return;
    }
    case 'manual.adjustCommanderDamage': {
      const p = ctx.state.players[action.player];
      if (!p || p.lost) throw new Error('no such player');
      if (!Number.isInteger(action.delta)) throw new Error('delta must be an integer');
      if (!ctx.state.players.some((q) => q.commanders.includes(action.commander))) throw new Error('not a commander');
      const before = p.commanderDamage[action.commander] ?? 0;
      const total = Math.max(0, before + action.delta);
      if (total === before) return;
      const delta = total - before;
      const life = action.life !== false ? { before: p.life, after: p.life - delta } : undefined;
      ctx.emit({ type: 'commanderDamageChanged', seat: action.player, cardId: action.commander, delta, total, ...(life ? { life } : {}) }, (d) => {
        const taken = d.players[action.player]!.commanderDamage;
        if (total === 0) delete taken[action.commander];
        else taken[action.commander] = total;
      });
      if (life) changeLife(ctx, action.player, -delta, 'manual');
      return;
    }
    case 'manual.reorderStack': {
      const stack = ctx.state.stack;
      const from = stack.findIndex((s) => s.stackId === action.stackId);
      if (from < 0) throw new Error('no such stack item');
      if (!Number.isInteger(action.position) || action.position < 0 || action.position >= stack.length) throw new Error('no such stack position');
      // `stack` is last = top; `position` counts from the top
      const to = stack.length - 1 - action.position;
      if (to === from) return;
      const item = stack[from]!;
      ctx.emit({ type: 'stackReordered', seat: action.seat, stackId: item.stackId, name: item.name, position: action.position }, (d) => {
        const [moved] = d.stack.splice(from, 1);
        d.stack.splice(to, 0, moved!);
      });
      return;
    }
    case 'manual.stackNote': {
      const text = typeof action.text === 'string' ? action.text.trim() : '';
      if (!text) throw new Error('a stack note needs some text');
      if (text.length > STACK_NOTE_MAX) throw new Error(`a stack note holds at most ${STACK_NOTE_MAX} characters`);
      const source = action.sourceObjectId ?? null;
      if (source !== null && !ctx.obj(source)) throw new Error('no such object');
      const stackId = ctx.state.counters.stackItem;
      ctx.emit({ type: 'stackNoteAdded', seat: action.seat, stackId, text, sourceObjectId: source }, (d) => {
        d.counters.stackItem++;
        d.stack.push({
          stackId,
          kind: 'note',
          controller: action.seat,
          name: text,
          description: '',
          objectId: source,
          cardId: null,
          scripted: false,
          permanent: false,
          effect: null,
          targetSpecs: [],
          targets: [],
          x: 0,
        });
      });
      return;
    }
    case 'manual.reorderPermanents': {
      const ids = action.objectIds;
      if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length) throw new Error('nothing to reorder');
      const yours = (id: ObjectId) => {
        const o = ctx.obj(id);
        return !!o && o.zone === 'battlefield' && o.controller === action.seat;
      };
      if (!ids.every(yours)) throw new Error('not a permanent you control');
      if (action.before !== null && (ids.includes(action.before) || !yours(action.before))) throw new Error('no such place on your battlefield');
      const current = displayOrder(ctx.state.battlefield, ctx.state.boardOrder);
      const moving = new Set(ids);
      const rest = current.filter((id) => !moving.has(id));
      const at = action.before === null ? rest.length : rest.indexOf(action.before);
      const order = [...rest.slice(0, at), ...ids, ...rest.slice(at)];
      if (order.every((id, i) => id === current[i])) return;
      ctx.emit({ type: 'permanentsReordered', seat: action.seat, objectIds: [...ids], before: action.before, order }, (d) => {
        d.boardOrder = order;
      });
      return;
    }
    case 'manual.addMarks':
    case 'manual.removeMarks':
    case 'manual.clearMarks':
      // the gesture began in an earlier turn: its arrows were already wiped with it
      if (action.turn !== ctx.state.turn.number) throw new Error('that turn already passed');
      if (action.type === 'manual.addMarks') addMarks(ctx, action.seat, action.marks);
      else if (action.type === 'manual.removeMarks') removeMarks(ctx, action.seat, action.marks);
      else clearMarks(ctx, action.seat);
      return;
    default:
      throw new Error(`unknown action ${(action as Action).type}`);
  }
}

/** A player counter is named by hand at the table ("rad", "a lenda de Zelda"): 1 to 40 characters, no edge spaces. */
function assertCounterName(counter: string): void {
  if (typeof counter !== 'string' || !counter.trim() || counter !== counter.trim() || counter.length > 40) {
    throw new Error('a counter name is 1 to 40 characters with no edge spaces');
  }
}

function setPlayerCounter(ctx: Ctx, player: Seat, counter: string, count: number): void {
  const before = ctx.state.players[player]!.counters[counter] ?? 0;
  if (before === count) return;
  ctx.emit({ type: 'playerCounterChanged', seat: player, counter, delta: count - before, total: count }, (d) => {
    const c = d.players[player]!.counters;
    if (count === 0) delete c[counter];
    else c[counter] = count;
  });
}

/** A reveal goes to the whole table or to seats at it — `project` reads `to` for every viewer, so a malformed one never reaches the state. */
function assertRevealTo(ctx: Ctx, to: Seat[] | 'all'): void {
  if (to === 'all') return;
  if (!Array.isArray(to) || !to.every((seat) => Number.isInteger(seat) && ctx.state.players[seat] !== undefined)) {
    throw new Error("a reveal goes to 'all' or to seats at the table");
  }
}

function grantReveal(
  ctx: Ctx,
  by: Seat,
  objectIds: ObjectId[],
  to: Seat[] | 'all',
  until: 'endOfTurn' | null = 'endOfTurn',
): void {
  ctx.emit({ type: 'revealed', by, objectIds, to, until }, (d) => {
    for (const objectId of objectIds) {
      d.reveals = d.reveals.filter((r) => r.objectId !== objectId);
      d.reveals.push({ objectId, to, until });
    }
  });
}

/**
 * The printed card as a token (ADR-029): name, types, P/T, keywords and the
 * script — copiable values read once, at creation, so no layer system is
 * involved. `overrides` is the "except it's a 1/1 Insect" part.
 */
function copySpec(state: GameState, o: GameObject, overrides: TokenOverrides): TokenSpec {
  const face = faceOf(state, o);
  const oracleId = state.cards[o.cardId]!.oracleId;
  const source = copiedOracleId(oracleId) ?? oracleId;
  return {
    name: face.name,
    colors: [...face.colors],
    types: [...face.types],
    subtypes: [...face.subtypes],
    supertypes: [...face.supertypes],
    ...(face.power !== undefined ? { power: face.power } : {}),
    ...(face.toughness !== undefined ? { toughness: face.toughness } : {}),
    keywords: [...face.keywords],
    ...(face.script ? { script: face.script } : {}),
    ...(face.typeLine === 'Emblem' ? { emblem: true as const, ...(face.oracleText ? { text: face.oracleText } : {}) } : {}),
    copyOf: source,
    ...overrides,
  };
}

/** A decision a resolving effect asked for was answered: the queue runs on, then priority (ADR-030). */
function resumeResolution(ctx: Ctx, chosen?: ObjectId[]): void {
  if (chosen) {
    ctx.set((d) => {
      if (d.resolution) d.resolution.env.chosen = chosen;
    });
  }
  if (continueResolution(ctx) && !ctx.state.pending) afterResolution(ctx);
}

/** Ends a library session: the decision it put on hold comes back, re-asked with a fresh id. At the table nothing was on hold. */
function resumeSuspended(ctx: Ctx): void {
  if (ctx.state.play !== 'table') {
    const prev = ctx.state.suspended;
    ctx.set((d) => {
      d.suspended = null;
      d.pending = prev;
    });
  }
  reissuePending(ctx);
}

/**
 * After a manual action or a concession the legal options may have changed, so
 * the pending decision is recomputed under a NEW id (stale choices are rejected).
 */
function reissuePending(ctx: Ctx): void {
  checkStateBasedActions(ctx);
  if (ctx.state.over) return;
  if (ctx.state.play === 'table') return reissueTablePending(ctx);
  if (ctx.state.pending?.kind === 'loopBreak') return;
  // ADR-051: a concede is the only thing that reaches here during the pregame
  // (manual actions are refused outright) — drop the lost seat's own open
  // request, if any, and let the roll/mulligan phase re-check whether it can
  // resolve without them, rather than falling into the single-`pending` switch.
  if (ctx.state.turn.number === 0) {
    if (ctx.state.firstPlayer && ctx.state.firstPlayer.chosen === null) return reconcileRoll(ctx);
    if (ctx.state.mulligan) return reconcileMulligan(ctx);
  }
  const p = ctx.state.pending;
  if (!p) {
    requestPriority(ctx);
    return;
  }
  switch (p.kind) {
    case 'priority':
      requestPriority(ctx);
      return;
    case 'targets':
      if (p.context.kind === 'trigger') return reissueTriggerTargets(ctx, p);
      // The cast/activation is still in progress; recompute legality lazily by cancelling back to priority.
      cancelCast(ctx);
      return;
    case 'payment':
      // The cast/activation is still in progress; recompute legality lazily by cancelling back to priority.
      cancelCast(ctx);
      return;
    case 'chooseX':
    case 'chooseModes':
      // Same as 'targets'/'payment': still in progress, recompute lazily by cancelling back to priority.
      cancelCast(ctx);
      return;
    case 'attackers': {
      const seat = ctx.state.players[p.seat]!.lost ? null : p.seat;
      if (seat === null) return nextStep(ctx);
      const candidates = attackerCandidates(ctx.state, seat);
      if (candidates.length === 0) return declareAttackers(ctx, seat, []);
      ctx.set((d) => {
        d.pending = { id: d.counters.decision++, seat, kind: 'attackers', candidates, planeswalkers: attackablePlaneswalkers(ctx.state, seat) };
      });
      return;
    }
    case 'blockers': {
      ctx.set((d) => {
        d.turn.blockersPending = d.turn.blockersPending.filter((s) => blockerCandidates(ctx.state, s).length > 0);
        d.pending = null;
      });
      askNextBlockers(ctx);
      return;
    }
    // 'mulligan'/'bottom' are pregame-only (ADR-051) — the branch above this
    // switch handles a concede during the pregame and returns before we ever
    // get here, so `state.pending` outside it is never one of these two kinds.
    case 'order':
      return reissueOrder(ctx, p.seat);
    case 'discard':
      return reissueDiscard(ctx, p.seat);
    case 'enterUntapped':
      return reissueEnterUntapped(ctx);
    case 'chooseObjects':
      if (p.forCost) {
        // a cost of a cast/activation in progress: recompute lazily, like 'payment'
        cancelCast(ctx);
        return;
      }
      ctx.set((d) => {
        d.pending = { ...p, id: d.counters.decision++ };
      });
      return;
    case 'optional':
      // a resolving effect is waiting on this: same question, fresh id
      ctx.set((d) => {
        d.pending = { ...p, id: d.counters.decision++ };
      });
      return;
    case 'librarySearch':
    case 'arrangeTop': {
      const next = refreshSession(ctx, p);
      ctx.set((d) => {
        d.counters.decision++;
        d.pending = next;
      });
      return;
    }
    case 'resolveUnscripted':
      return reissueResolveUnscripted(ctx, p);
    // `loopBreak` never reaches here: early return above keeps the decision parked.
  }
}

/**
 * Table mode: outside the pregame nothing is asked except the library sessions
 * seats opened by hand, one per seat in `open` (R12) — priority is never
 * requested, and `pending` (the `open[0]` mirror) is null when nobody looks.
 * A session whose cards changed is re-asked under a new id; one that didn't
 * keeps its id, so another seat's gesture never makes its answer stale. A seat
 * that left loses its session.
 */
function reissueTablePending(ctx: Ctx): void {
  if (ctx.state.turn.number === 0) {
    if (ctx.state.firstPlayer && ctx.state.firstPlayer.chosen === null) return reconcileRoll(ctx);
    if (ctx.state.mulligan) return reconcileMulligan(ctx);
  }
  const open = ctx.state.open;
  const next: DecisionRequest[] = [];
  for (const p of open) {
    // a seat that left takes its session along, and so does a library that left with its owner
    if (!isLibrarySession(p) || ctx.state.players[p.seat]!.lost || ctx.state.players[p.player]!.lost) continue;
    const fresh = refreshSession(ctx, p);
    if (sameSession(fresh, p)) {
      next.push(p);
      continue;
    }
    ctx.set((d) => {
      d.counters.decision++;
    });
    next.push(fresh);
  }
  if (next.length !== open.length || next.some((r, i) => r !== open[i]) || ctx.state.pending !== (open[0] ?? null)) setOpen(ctx, next);
}

function sameSession(a: LibrarySession, b: LibrarySession): boolean {
  const same = (x: ObjectId[], y: ObjectId[]) => x.length === y.length && x.every((id, i) => id === y[i]);
  if (!same(a.cards, b.cards)) return false;
  return a.kind !== 'librarySearch' || b.kind !== 'librarySearch' || same(a.candidates, b.candidates);
}

/**
 * ADR-051 migration follow-up: completes an old sequential-mulligan snapshot
 * (`migrateState`, state.ts) that has alive seats never dealt a hand under
 * the old one-seat-at-a-time order — dealing cards needs a `Ctx`, which a
 * pure state migration doesn't have. A no-op when there's nothing to catch up.
 */
export function completePregameMigration(state: GameState): GameState {
  if (!state.mulligan) return state;
  const ctx = new Ctx(state);
  completeMigratedMulligan(ctx);
  return ctx.state;
}

/** Convenience for tests and tools: names of a seat's hand. */
export function handNames(state: GameState, seat: Seat): string[] {
  return state.zones[seat]!.hand.map((id) => computeCharacteristics(state, state.objects[id]!).name);
}

export function findInHand(state: GameState, seat: Seat, name: string): ObjectId | undefined {
  return state.zones[seat]!.hand.find((id) => computeCharacteristics(state, state.objects[id]!).name === name);
}

export function findOnBattlefield(state: GameState, name: string, controller?: Seat): ObjectId | undefined {
  return state.battlefield.find((id) => {
    const o = state.objects[id]!;
    return computeCharacteristics(state, o).name === name && (controller === undefined || o.controller === controller);
  });
}
