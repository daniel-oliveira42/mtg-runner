/**
 * apply(state, action) → { steps, state, pending, error? }
 *
 * - One {event, state} per semantic event, in order.
 * - `pending` is always set while the game is running: the engine is always
 *   waiting for exactly one seat to choose among enumerated options.
 * - Any invalid action returns `error` and leaves the state untouched (atomic).
 */
import type { GameState, PlayerState, PlayerZones } from './state';
import type { Action } from './actions';
import type { DecisionRequest, Choice } from './decisions';
import type { CardDefinition } from './cards';
import { isScripted } from './cards';
import { unsupportedScriptFeatures } from './effects';
import type { CardId, ObjectId, OracleId, PrintId, Seat } from './ids';
import { initialCounters } from './ids';
import { seedRng, shuffleInPlace } from './rng';
import {
  addCounters,
  addModifier,
  changeLife,
  createToken,
  drawCards,
  isCommanderCard,
  millCards,
  moveCard,
  putInGraveyardOrCommandZone,
  removeModifier,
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
  finishEnterUntapped,
  finishOrder,
  finishTrigger,
  reissueEnterUntapped,
  losePlayer,
  nextStep,
  onPass,
  requestPriority,
  reissueDiscard,
  reissueOrder,
  reissueResolveUnscripted,
  reissueTriggerTargets,
  attackerCandidates,
  blockerCandidates,
  checkStateBasedActions,
} from './turn';
import { beginCast, cancelCast, chooseCastTargets, finishCast, playLand, validateTargets } from './cast';
import { beginActivate, chooseActivateTargets, finishActivate } from './activate';
import { beginMulligans, chooseBottom, decideMulligan, reissueBottom, reissueMulligan } from './mulligan';
import { computeCharacteristics } from './characteristics';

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
  format: 'commander' | 'freeform';
  players: PlayerConfig[];
  defs: CardDefinition[];
  startingPlayer?: Seat;
  startingLife?: number;
  handSize?: number;
  /** throw if a scripted card uses features the M0 engine cannot run (default true) */
  strictScripts?: boolean;
}

export interface StepResult {
  steps: Step[];
  state: GameState;
  pending: DecisionRequest | null;
  error?: string;
}

export function createGame(config: GameConfig): StepResult {
  const ruleset = getRuleset(config.format);
  const defs: Record<OracleId, CardDefinition> = {};
  for (const d of config.defs) {
    defs[d.oracleId] = d;
    if (config.strictScripts !== false && isScripted(d)) {
      const problems = unsupportedScriptFeatures(d.faces[0]!.script!);
      if (problems.length) throw new Error(`${d.name}: ${problems.join(', ')}`);
    }
  }

  const n = config.players.length;
  if (n < 2) throw new Error('need at least two players');
  const startingPlayer = config.startingPlayer ?? 0;
  const state: GameState = {
    format: config.format,
    seed: config.seed,
    rng: seedRng(config.seed),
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
      active: startingPlayer,
      step: 'cleanup',
      priority: null,
      passed: [],
      startingPlayer,
      blockersPending: [],
      attackersDeclared: false,
      combatDamageSubstep: null,
      discardPending: [],
    },
    pending: null,
    reveals: [],
    over: null,
    mulligan: null,
    handSize: config.handSize ?? 7,
    triggerBatches: [],
    entryChoices: [],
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
      lost: false,
      lostReason: null,
      manualAllowed: pc.manualAllowed ?? true,
      landsPlayedThisTurn: 0,
      commanders: [],
      commanderCasts: {},
      commanderDamage: {},
      drewFromEmpty: false,
      mulligans: 0,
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
  ctx.emit({ type: 'gameStarted', seed: config.seed, players: n, format: config.format });
  beginMulligans(ctx);
  return { steps: ctx.steps, state: ctx.state, pending: ctx.state.pending };
}

export function apply(state: GameState, action: Action): StepResult {
  if (state.over) return { steps: [], state, pending: null, error: 'game is over' };
  const ctx = new Ctx(state);
  try {
    dispatch(ctx, action);
  } catch (e) {
    return { steps: [], state, pending: state.pending, error: e instanceof Error ? e.message : String(e) };
  }
  return { steps: ctx.steps, state: ctx.state, pending: ctx.state.pending };
}

function dispatch(ctx: Ctx, action: Action): void {
  const state = ctx.state;
  const player = state.players[action.seat];
  if (!player) throw new Error(`no seat ${action.seat}`);
  if (player.lost) throw new Error('player has lost');

  if (action.type === 'decide') {
    const p = state.pending;
    if (!p) throw new Error('no pending decision');
    if (p.id !== action.decisionId) throw new Error('stale decision');
    if (p.seat !== action.seat) throw new Error('not your decision');
    handleChoice(ctx, p, action.choice);
    return;
  }
  if (action.type === 'concede') {
    losePlayer(ctx, action.seat, 'concede');
    checkStateBasedActions(ctx);
    if (!ctx.state.over) reissuePending(ctx);
    return;
  }
  if (!player.manualAllowed) throw new Error('manual actions are not allowed for this seat');
  handleManual(ctx, action);
  reissuePending(ctx);
}

function handleChoice(ctx: Ctx, pending: DecisionRequest, choice: Choice): void {
  const seat = pending.seat;
  switch (pending.kind) {
    case 'priority': {
      if (choice.kind === 'pass') return onPass(ctx, seat);
      if (choice.kind === 'playLand') {
        if (!pending.options.some((o) => o.kind === 'playLand' && o.objectId === choice.objectId)) throw new Error('cannot play that land');
        return playLand(ctx, seat, choice.objectId);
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
      if (c.kind === 'cast') return finishCast(ctx, seat, c.objectId, c.fromZone, choice.targets, c.x, c.pay);
      if (c.kind === 'activate') return finishActivate(ctx, seat, c.objectId, c.abilityIndex, choice.targets, c.x, c.pay);
      return finishTrigger(ctx, c.objectId, c.cardId, c.controller, c.name, c.effect, specs, choice.targets);
    }
    case 'payment': {
      if (choice.kind === 'cancel') return cancelCast(ctx);
      if (choice.kind !== 'payment') throw new Error('expected payment');
      const c = pending.context;
      ctx.set((d) => {
        d.pending = null;
      });
      return c.kind === 'cast'
        ? finishCast(ctx, seat, c.objectId, c.fromZone, c.targets, c.x, { exact: choice.sources })
        : finishActivate(ctx, seat, c.objectId, c.abilityIndex, c.targets, c.x, { exact: choice.sources });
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
        ? chooseCastTargets(ctx, seat, c.objectId, c.fromZone, choice.x, c.pay)
        : chooseActivateTargets(ctx, seat, c.objectId, c.abilityIndex, choice.x, c.pay);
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
    case 'resolveUnscripted':
      if (choice.kind === 'cancel') throw new Error('the spell already resolved — finish executing its effect');
      if (choice.kind !== 'done') throw new Error('expected done');
      ctx.set((d) => {
        d.pending = null;
      });
      return requestPriority(ctx);
  }
}

function handleManual(ctx: Ctx, action: Action): void {
  switch (action.type) {
    case 'manual.moveCard': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      if (o.zone === 'stack') throw new Error('cannot move a spell off the stack manually');
      const owner = ctx.state.cards[o.cardId]!.owner;
      moveCard(ctx, action.objectId, action.to, 'manual', {
        controller: action.to === 'battlefield' ? action.seat : owner,
        position: action.position,
        manual: true,
      });
      return;
    }
    case 'manual.adjustLife':
      changeLife(ctx, action.player, action.delta, 'manual');
      return;
    case 'manual.setCounters': {
      const o = ctx.obj(action.objectId);
      if (!o) throw new Error('no such object');
      addCounters(ctx, action.objectId, action.counter, action.count - (o.counters[action.counter] ?? 0), true);
      return;
    }
    case 'manual.tap':
      if (!ctx.obj(action.objectId)) throw new Error('no such object');
      tapObject(ctx, action.objectId, action.tapped, true);
      return;
    case 'manual.addModifier':
      if (!addModifier(ctx, action.objectId, { ...action.modifier, source: 'manual' })) throw new Error('no such object');
      return;
    case 'manual.removeModifier':
      removeModifier(ctx, action.objectId, action.modifierId);
      return;
    case 'manual.reveal': {
      for (const id of action.objectIds) if (!ctx.obj(id)) throw new Error(`no such object ${id}`);
      ctx.emit({ type: 'revealed', objectIds: action.objectIds, to: action.to, until: action.until }, (d) => {
        for (const objectId of action.objectIds) {
          d.reveals = d.reveals.filter((r) => r.objectId !== objectId);
          d.reveals.push({ objectId, to: action.to, until: action.until });
        }
      });
      return;
    }
    case 'manual.createToken':
      createToken(ctx, action.controller ?? action.seat, action.token);
      return;
    case 'manual.counter': {
      const item = ctx.state.stack.find((s) => s.stackId === action.stackId);
      if (!item) throw new Error('no such stack item');
      const to = action.to ?? 'graveyard';
      ctx.emit({ type: 'spellCountered', stackId: item.stackId, name: item.name, controller: item.controller, to }, (d) => {
        d.stack = d.stack.filter((s) => s.stackId !== action.stackId);
        d.turn.passed = [];
      });
      if (item.kind === 'spell' && item.objectId !== null && ctx.obj(item.objectId)) {
        if (isCommanderCard(ctx.state, item.cardId)) putInGraveyardOrCommandZone(ctx, item.objectId, 'counter');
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
      }
      ctx.emit({ type: 'attached', objectId: action.objectId, to: action.to }, (d) => {
        d.objects[action.objectId]!.attachedTo = action.to;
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
    case 'manual.mill':
      if (action.count < 1) throw new Error('mill count must be at least 1');
      millCards(ctx, action.player, action.count);
      return;
    case 'manual.draw':
      if (action.count < 1) throw new Error('draw count must be at least 1');
      drawCards(ctx, action.player, action.count);
      return;
    default:
      throw new Error(`unknown action ${(action as Action).type}`);
  }
}

/**
 * After a manual action or a concession the legal options may have changed, so
 * the pending decision is recomputed under a NEW id (stale choices are rejected).
 */
function reissuePending(ctx: Ctx): void {
  const p = ctx.state.pending;
  checkStateBasedActions(ctx);
  if (ctx.state.over) return;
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
      // Same as 'targets'/'payment': still in progress, recompute lazily by cancelling back to priority.
      cancelCast(ctx);
      return;
    case 'attackers': {
      const seat = ctx.state.players[p.seat]!.lost ? null : p.seat;
      if (seat === null) return nextStep(ctx);
      const candidates = attackerCandidates(ctx.state, seat);
      if (candidates.length === 0) return declareAttackers(ctx, seat, []);
      ctx.set((d) => {
        d.pending = { id: d.counters.decision++, seat, kind: 'attackers', candidates };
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
    case 'mulligan':
      return reissueMulligan(ctx, p.seat);
    case 'bottom':
      return reissueBottom(ctx, p.seat);
    case 'order':
      return reissueOrder(ctx, p.seat);
    case 'discard':
      return reissueDiscard(ctx, p.seat);
    case 'enterUntapped':
      return reissueEnterUntapped(ctx);
    case 'resolveUnscripted':
      return reissueResolveUnscripted(ctx, p);
  }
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
