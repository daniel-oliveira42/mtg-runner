/**
 * Ctx accumulates `steps`: one {event, state} pair per semantic event. Each
 * event is one Immer `produce`, so the state after every event is retained
 * (structural sharing makes this cheap). The UI renders steps[i].state while
 * playing steps[i].event — never the final state ahead of the queue.
 */
import { produce, type Draft } from 'immer';
import type { GameState, GameObject, Modifier, QueuedTrigger, Target, Zone } from './state';
import type { GameEvent, MoveReason } from './events';
import type { DecisionRequest } from './decisions';
import type { CardId, ObjectId, Seat } from './ids';
import type { Ability, Condition, Effect, Selector, TargetSpec, Trigger } from './effects';
import type { ManaType, TokenSpec } from './cards';
import { tokenToDefinition } from './cards';
import {
  baseCharacteristics,
  computeCharacteristics,
  faceOf,
  matchesCharacteristics,
  matchesSelector,
  type Characteristics,
} from './characteristics';
import { describeEffect } from './effects';
import { referencedSources, referencedSubjects } from './trigger-subjects';
import { envFor, evalCondition, resolveAmount } from './conditions';
import {
  isLoopBreakPending,
  MAX_EVENTS_PER_APPLY,
  MAX_OBJECTS,
  MAX_STACK,
  MAX_TRIGGER_ITEMS,
  objectCount,
  triggerItemCount,
  type LoopBreakReason,
} from './runaway';

export interface Step {
  event: GameEvent;
  state: GameState;
}

export class Ctx {
  steps: Step[] = [];
  /**
   * The zone-change event in progress: cards moved under the same key moved
   * together ("one or more cards …"). The object counter only grows, so a new
   * key never collides with one a queued trigger still carries.
   */
  moveBatch: number;
  constructor(public state: GameState) {
    this.moveBatch = state.counters.object;
  }

  /** The moves from here on are a new event (one effect step, one SBA pass). */
  beginMoveBatch(): void {
    this.moveBatch = this.state.counters.object;
  }

  emit(event: GameEvent, mutate?: (d: Draft<GameState>) => void): void {
    if (this.state.over) return;
    if (isLoopBreakPending(this.state) && event.type !== 'gameEnded') return;
    if (this.steps.length >= MAX_EVENTS_PER_APPLY) {
      openLoopBreak(this, 'events');
      return;
    }
    this.state = produce(this.state, (d) => {
      if (mutate) mutate(d);
    });
    this.steps.push({ event, state: this.state });
  }

  /** Plumbing without a semantic event (pending/priority bookkeeping). Keep rare. */
  set(mutate: (d: Draft<GameState>) => void): void {
    this.state = produce(this.state, mutate);
  }

  obj(id: ObjectId): GameObject | undefined {
    return this.state.objects[id];
  }

  nameOf(objectId: ObjectId): string {
    const o = this.obj(objectId);
    return o ? faceOf(this.state, o).name : `#${objectId}`;
  }
}

export function aliveSeats(state: GameState): Seat[] {
  return state.players.filter((p) => !p.lost).map((p) => p.seat);
}

export function runawayStopped(ctx: Ctx): boolean {
  return !!ctx.state.over || isLoopBreakPending(ctx.state);
}

/** Seat that answers `loopBreak`: current pending human, else first alive human, else the pending seat (bot-only sim). */
export function loopBreakDecider(state: GameState): Seat {
  const pendingSeat = state.pending?.seat;
  if (pendingSeat !== undefined) {
    const p = state.players[pendingSeat];
    if (p && !p.lost && p.manualAllowed) return pendingSeat;
  }
  const human = state.players.find((p) => !p.lost && p.manualAllowed);
  if (human) return human.seat;
  if (pendingSeat !== undefined && state.players[pendingSeat] && !state.players[pendingSeat]!.lost) return pendingSeat;
  return aliveSeats(state)[0] ?? 0;
}

/** Idempotent: a second trip in the same apply does nothing. */
export function openLoopBreak(ctx: Ctx, reason: LoopBreakReason): void {
  if (ctx.state.over || isLoopBreakPending(ctx.state)) return;
  const seat = loopBreakDecider(ctx.state);
  const alive = aliveSeats(ctx.state);
  ctx.set((d) => {
    d.pending = { id: d.counters.decision++, seat, kind: 'loopBreak', reason, alive };
  });
}

export function finishLoopBreak(ctx: Ctx, result: { kind: 'draw' } | { kind: 'winner'; seat: Seat }): void {
  const alive = aliveSeats(ctx.state);
  let winner: Seat | null = null;
  if (result.kind === 'winner') {
    if (!alive.includes(result.seat)) throw new Error('that player has already lost');
    winner = result.seat;
  }
  ctx.set((d) => {
    d.pending = null;
    d.resolution = null;
  });
  ctx.emit({ type: 'gameEnded', winner }, (d) => {
    d.over = { winner };
    d.marks = [];
  });
}

export function nextAliveAfter(state: GameState, seat: Seat): Seat {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const s = (seat + i) % n;
    if (!state.players[s]!.lost) return s;
  }
  return seat;
}

/** First alive seat at or after startingPlayer — the seat that opens each round. */
export function roundLeader(state: GameState): Seat {
  const n = state.players.length;
  const start = state.turn.startingPlayer;
  for (let i = 0; i < n; i++) {
    const s = (start + i) % n;
    if (!state.players[s]!.lost) return s;
  }
  return start;
}

/** Alive seat that plays immediately before `seat` in turn order. */
export function lastAliveBefore(state: GameState, seat: Seat): Seat {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const s = (seat - i + n) % n;
    if (!state.players[s]!.lost) return s;
  }
  return seat;
}

/**
 * Mints `n` fresh decision ids in one go (ADR-051: the pregame opens several
 * requests — one per seat — in the same step, not just one).
 */
export function mintDecisionIds(ctx: Ctx, n: number): number[] {
  const start = ctx.state.counters.decision;
  ctx.set((d) => {
    d.counters.decision += n;
  });
  return Array.from({ length: n }, (_, i) => start + i);
}

/**
 * The writer of `GameState.open` and its mirror, `pending` (ADR-051) — with
 * `openSession` (library.ts), which does the same inside its own event:
 * `pending` becomes `open[0]`, ordered from the starting player, so a caller
 * that still thinks in terms of one global pending decision — `drive`, bots,
 * `helpers.start()` — keeps seeing exactly one at a time, just not always the
 * same seat's. Sorting never changes an entry's `id`, so a seat whose request
 * carries over untouched keeps answering with the same id it already has.
 */
export function setOpen(ctx: Ctx, open: DecisionRequest[]): void {
  const sorted = orderOpen(ctx.state, open);
  ctx.set((d) => {
    d.open = sorted;
    d.pending = sorted[0] ?? null;
  });
}

/** `open` ordered from the starting player, as `setOpen` keeps it. */
export function orderOpen(state: Pick<GameState, 'players' | 'turn'>, open: DecisionRequest[]): DecisionRequest[] {
  const n = state.players.length;
  const start = state.turn.startingPlayer;
  const order = (seat: Seat) => (seat - start + n) % n;
  return [...open].sort((a, b) => order(a.seat) - order(b.seat));
}

export function isCommanderCard(state: GameState, cardId: CardId): boolean {
  const c = state.cards[cardId];
  if (!c) return false;
  return state.players[c.owner]!.commanders.includes(cardId);
}

function removeFromZone(d: Draft<GameState>, obj: GameObject): void {
  if (obj.zone === 'battlefield') {
    d.battlefield = d.battlefield.filter((x) => x !== obj.objectId);
  } else if (obj.zone !== 'stack') {
    const owner = d.cards[obj.cardId]!.owner;
    const z = d.zones[owner]!;
    z[obj.zone] = z[obj.zone].filter((x) => x !== obj.objectId);
  }
}

function addToZone(d: Draft<GameState>, id: ObjectId, zone: Zone, owner: Seat, position: 'top' | 'bottom'): void {
  if (zone === 'battlefield') d.battlefield.push(id);
  else if (zone !== 'stack') {
    const arr = d.zones[owner]![zone];
    if (zone === 'library' && position === 'top') arr.unshift(id);
    else arr.push(id);
  }
}

/**
 * Moves a card between zones. The object gets a NEW ObjectId (CR 400.7);
 * the CardId stays. Fires enters-the-battlefield and dies triggers.
 */
export function moveCard(
  ctx: Ctx,
  objectId: ObjectId,
  to: Zone,
  reason: MoveReason,
  opts: {
    position?: 'top' | 'bottom';
    controller?: Seat;
    manual?: boolean;
    tapped?: boolean;
    faceDown?: boolean;
    /** the seat exiling it face down, when that is not its owner */
    exiledBy?: Seat;
    enteredFrom?: Zone;
    /** enter with this face up — "return it transformed" (ADR-032) */
    faceIndex?: number;
    /** the X its spell was cast with, for "when this enters, … X" (CR 107.3m, ADR-037) */
    x?: number;
  } = {},
): ObjectId {
  const obj = ctx.obj(objectId);
  if (!obj) throw new Error(`no object ${objectId}`);
  const card = ctx.state.cards[obj.cardId]!;
  const from = obj.zone;
  const newId = ctx.state.counters.object;
  const controller = to === 'battlefield' ? (opts.controller ?? obj.controller) : card.owner;
  const lastKnown = from === 'battlefield' ? computeCharacteristics(ctx.state, obj) : null;
  const rememberSubject = lastKnown && referencedSubjects(ctx.state).has(objectId);
  const rememberSource = lastKnown && referencedSources(ctx.state).has(objectId);
  const attached = from === 'battlefield' ? ctx.state.battlefield.filter((id) => ctx.state.objects[id]?.attachedTo === objectId) : [];
  const ceased = card.isToken && to !== 'battlefield';
  const faceDown = !!opts.faceDown && (to === 'exile' || to === 'battlefield');
  const enteringIsCreature = to === 'battlefield' && (faceDown || computeCharacteristics(ctx.state, obj).isCreature);
  // CR 711.8: a double-faced card enters with its front face up unless told otherwise.
  const faceIndex = to === 'battlefield' || to === 'stack' ? (opts.faceIndex ?? 0) : 0;
  const entry = to === 'battlefield' ? entryTapped(ctx.state, obj, controller, faceIndex) : { tapped: false, ask: false, forced: false };
  const loyalty = to === 'battlefield' ? startingLoyalty(ctx.state, obj, faceIndex) : null;
  const entryCounters = to === 'battlefield' ? enteringCounters(ctx.state, obj, controller, faceIndex) : {};

  ctx.emit(
    {
      type: 'cardMoved',
      cardId: obj.cardId,
      from,
      to,
      oldObjectId: objectId,
      newObjectId: newId,
      owner: card.owner,
      controller,
      reason,
      ...(ceased ? { ceased: true } : {}),
      ...(opts.manual ? { manual: true } : {}),
      ...(faceDown ? { faceDown: true as const } : {}),
    },
    (d) => {
      d.counters.object++;
      removeFromZone(d, obj);
      delete d.objects[objectId];
      if (rememberSubject) {
        d.departedSubjectSubtypes = { ...d.departedSubjectSubtypes, [objectId]: lastKnown!.subtypes };
      }
      if (rememberSource) {
        d.departedSourcePower = { ...d.departedSourcePower, [objectId]: lastKnown!.power ?? 0 };
      }
      for (const other of Object.values(d.objects)) {
        if (other.blocking.length) other.blocking = other.blocking.filter((x) => x !== objectId);
        if (other.attachedTo === objectId) other.attachedTo = null;
      }
      d.reveals = d.reveals.filter((r) => r.objectId !== objectId);
      if (!ceased) {
        d.objects[newId] = {
          objectId: newId,
          cardId: obj.cardId,
          zone: to,
          controller,
          faceIndex,
          tapped: entry.tapped || (to === 'battlefield' && !!opts.tapped),
          ...(faceDown ? { faceDown: true } : {}),
          ...(faceDown && to === 'exile' && opts.exiledBy !== undefined && opts.exiledBy !== card.owner ? { exiledBy: opts.exiledBy } : {}),
          enteredFrom: opts.enteredFrom ?? from,
          summoningSick: enteringIsCreature,
          damage: 0,
          deathtouched: false,
          // CR 306.5b: a planeswalker enters with its printed loyalty in loyalty counters (ADR-033).
          counters: { ...entryCounters, ...(loyalty !== null ? { loyalty } : {}) },
          modifiers: [],
          attacking: null,
          blocked: false,
          blocking: [],
          attachedTo: null,
          enteredTurn: d.turn.number,
          ...(to === 'battlefield' && opts.x ? { xPaid: opts.x } : {}),
        };
        addToZone(d, newId, to, card.owner, opts.position ?? 'top');
        if (entry.ask) d.entryChoices.push({ objectId: newId, controller, ...(opts.tapped || entry.forced ? { keepTapped: true as const } : {}) });
      }
    },
  );

  if (to === 'battlefield' && ctx.obj(newId)) {
    recordEntry(ctx, newId);
    fireTriggers(ctx, { on: 'entersBattlefield', objectId: newId });
  }
  if (from === 'graveyard' && !ceased) fireTriggers(ctx, { on: 'leavesGraveyard', objectId: newId });
  if (from === 'battlefield' && lastKnown) {
    fireTriggers(ctx, { on: 'leavesBattlefield', cardId: obj.cardId, controller: obj.controller, lastKnown, token: card.isToken });
  }
  if (to === 'graveyard' && !ceased) fireTriggers(ctx, { on: 'putIntoGraveyard', objectId: newId });
  if (to === 'exile' && !ceased) fireTriggers(ctx, { on: 'exiled', objectId: newId, from, owner: card.owner });
  if (from === 'battlefield' && to === 'graveyard' && lastKnown) {
    fireTriggers(ctx, { on: 'dies', cardId: obj.cardId, controller: obj.controller, lastKnown, attached, ...(ceased ? {} : { newObjectId: newId }) });
  }
  return newId;
}

/**
 * "Enters with N +1/+1 counters" from the entering card itself, or from a
 * permanent already there whose `applies` matches it (Giada) — decided as it
 * enters, like `entersTapped` (ADR-035).
 */
function enteringCounters(state: GameState, obj: GameObject, controller: Seat, faceIndex: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (state.play === 'table') return out; // table mode reads no script
  const add = (counter: string, n: number) => {
    if (n > 0) out[counter] = (out[counter] ?? 0) + n;
  };
  const def = state.defs[state.cards[obj.cardId]!.oracleId];
  for (const ab of (def?.faces[faceIndex] ?? def?.faces[0])?.script?.abilities ?? []) {
    if (ab.kind === 'entersWithCounters' && !ab.applies) add(ab.counter, resolveAmount(state, ab.count, envFor(controller, null)));
  }
  const entering = computeCharacteristicsAs(state, obj, faceIndex);
  for (const hid of state.battlefield) {
    const holder = state.objects[hid];
    if (!holder || hid === obj.objectId) continue;
    for (const ab of faceOf(state, holder).script?.abilities ?? []) {
      if (ab.kind !== 'entersWithCounters' || !ab.applies) continue;
      if (ab.applies.controller === 'you' && controller !== holder.controller) continue;
      if (ab.applies.controller === 'opponent' && controller === holder.controller) continue;
      if (!matchesCharacteristics(entering, ab.applies, false, false)) continue;
      add(ab.counter, resolveAmount(state, ab.count, envFor(holder.controller, holder.objectId)));
    }
  }
  return out;
}

function computeCharacteristicsAs(state: GameState, obj: GameObject, faceIndex: number): Characteristics {
  return baseCharacteristics(state, { ...obj, faceIndex, zone: 'battlefield' });
}

/** The loyalty a permanent enters with, if that face is a planeswalker (ADR-033). */
function startingLoyalty(state: GameState, obj: GameObject, faceIndex: number): number | null {
  if (state.play === 'table') return null; // the table puts loyalty counters by hand
  const def = state.defs[state.cards[obj.cardId]!.oracleId];
  const face = def?.faces[faceIndex] ?? def?.faces[0];
  if (!face || !face.types.includes('Planeswalker')) return null;
  return face.loyalty ?? face.script?.loyalty ?? null;
}

/**
 * "Enters tapped [unless …]" (ADR-028), decided against the battlefield as it
 * is BEFORE this permanent arrives — "unless you control two or more other
 * lands" never counts the land itself. A permanent with a way out (pay life,
 * reveal a card) enters tapped and `ask`s its controller before priority.
 */
function entryTapped(state: GameState, obj: GameObject, controller: Seat, faceIndex = 0): { tapped: boolean; ask: boolean; forced: boolean } {
  if (state.play === 'table') return { tapped: false, ask: false, forced: false };
  const entering = computeCharacteristicsAs(state, obj, faceIndex);
  const forced = state.battlefield.some(id => {
    const holder = state.objects[id];
    if (!holder || holder.controller === controller || holder.modifiers.some(m => m.flags?.includes('losesAbilities'))) return false;
    return faceOf(state, holder).script?.abilities.some(a => a.kind === 'opponentsEnterTapped' && a.types.some(type => entering.types.includes(type))) ?? false;
  });
  const def = state.defs[state.cards[obj.cardId]!.oracleId];
  const ab = (def?.faces[faceIndex] ?? def?.faces[0])?.script?.abilities.find((a) => a.kind === 'entersTapped');
  if (!ab || ab.kind !== 'entersTapped') return { tapped: forced, ask: false, forced };
  if (ab.unless && evalCondition(state, ab.unless, envFor(controller, null))) return { tapped: forced, ask: false, forced };
  return { tapped: true, ask: ab.orPayLife !== undefined || ab.orReveal !== undefined, forced };
}

/** Destroy/SBA death with the M0 commander replacement: commanders go back to the command zone automatically. */
export function putInGraveyardOrCommandZone(ctx: Ctx, objectId: ObjectId, reason: MoveReason, whenYouDo?: Effect): void {
  const obj = ctx.obj(objectId);
  if (!obj) return;
  if (reason === 'sacrifice' && obj.zone === 'battlefield') {
    const lastKnown = computeCharacteristics(ctx.state, obj);
    const sacrificed = { on: 'sacrificed' as const, cardId: obj.cardId, controller: obj.controller, lastKnown, token: !!ctx.state.cards[obj.cardId]?.isToken };
    const batchStart = ctx.state.triggerBatches.length;
    moveOrReturn(ctx, obj, objectId, reason);
    if (whenYouDo && !runawayStopped(ctx)) {
      // This action's leave/dies triggers and its reflexive trigger wait for the
      // same priority window. Let their controllers order them together (603.3b).
      const additional = ctx.state.triggerBatches.slice(batchStart).flatMap(batch =>
        batch.items.map(({ ability, ...holder }) => ({ holder, ability })),
      );
      ctx.set(d => { d.triggerBatches.splice(batchStart); });
      additional.push({
        holder: { objectId, cardId: obj.cardId, controller: obj.controller, name: lastKnown.name },
        ability: { kind: 'triggered', trigger: { on: 'sacrificed', which: { isSelf: true } }, effect: whenYouDo },
      });
      fireTriggers(ctx, sacrificed, additional);
    } else {
      fireTriggers(ctx, sacrificed);
    }
    return;
  }
  moveOrReturn(ctx, obj, objectId, reason);
}

function moveOrReturn(ctx: Ctx, obj: GameObject, objectId: ObjectId, reason: MoveReason): void {
  if (isCommanderCard(ctx.state, obj.cardId)) {
    // Dies triggers still fire on the way (CR 903.9a: it is put into the graveyard first in real rules).
    const lastKnown = obj.zone === 'battlefield' ? computeCharacteristics(ctx.state, obj) : null;
    moveCard(ctx, objectId, 'command', 'commanderReturn');
    if (lastKnown) fireTriggers(ctx, { on: 'dies', cardId: obj.cardId, controller: obj.controller, lastKnown });
    return;
  }
  moveCard(ctx, objectId, 'graveyard', reason);
}

export function changeLife(ctx: Ctx, seat: Seat, delta: number, reason: 'gain' | 'loss' | 'manual'): void {
  if (delta === 0) return;
  const p = ctx.state.players[seat]!;
  if (p.lost) return;
  ctx.emit({ type: 'lifeChanged', seat, delta, life: p.life + delta, reason }, (d) => {
    const pl = d.players[seat]!;
    pl.life += delta;
    if (reason === 'gain' && delta > 0) pl.lifeGainedThisTurn = (pl.lifeGainedThisTurn ?? 0) + delta;
    if (reason !== 'manual' && delta < 0) pl.lifeLostThisTurn = (pl.lifeLostThisTurn ?? 0) - delta;
  });
  if (reason === 'gain' && delta > 0) fireTriggers(ctx, { on: 'lifeGained', player: seat, amount: delta });
}

/** Credit/debit on the floating pool (ADR-049), including resolving effects. Total never goes negative. */
export function changeMana(ctx: Ctx, seat: Seat, pip: ManaType, delta: number): void {
  if (delta === 0) return;
  const current = ctx.state.players[seat]!.mana?.[pip] ?? 0;
  const total = current + delta;
  if (total < 0) throw new Error('no mana of that type');
  ctx.emit({ type: 'manaChanged', seat, pip, delta, total }, (d) => {
    writeMana(d.players[seat]!, pip, total);
  });
}

/** Silent spend during payment — the spell/activation is the audit trail. */
export function spendFloating(ctx: Ctx, seat: Seat, spend: Partial<Record<ManaType, number>>): void {
  const entries = Object.entries(spend).filter(([, n]) => n);
  if (!entries.length) return;
  ctx.set((d) => {
    const pl = d.players[seat]!;
    for (const [pip, n] of entries) writeMana(pl, pip as ManaType, (pl.mana?.[pip as ManaType] ?? 0) - (n ?? 0));
  });
}

/** CR 500.4 / ADR-049: unused floating mana empties when the step ends. */
export function emptyManaPools(ctx: Ctx): void {
  for (const p of ctx.state.players) {
    if (!p.mana || Object.keys(p.mana).length === 0) continue;
    ctx.emit({ type: 'manaEmptied', seat: p.seat }, (d) => {
      delete d.players[p.seat]!.mana;
    });
  }
}

function writeMana(pl: { mana?: Partial<Record<ManaType, number>> }, pip: ManaType, total: number): void {
  const mana = { ...(pl.mana ?? {}) };
  if (total <= 0) delete mana[pip];
  else mana[pip] = total;
  if (Object.keys(mana).length === 0) delete pl.mana;
  else pl.mana = mana;
}

export function dealDamage(ctx: Ctx, source: ObjectId | null, target: Target, amount: number, combat: boolean): void {
  if (amount <= 0) return;
  const srcObj = source !== null ? ctx.obj(source) : undefined;
  const srcCh = srcObj ? computeCharacteristics(ctx.state, srcObj) : null;
  const deathtouch = !!srcCh?.keywords.includes('deathtouch');
  const lifelink = !!srcCh?.keywords.includes('lifelink');

  if (target.kind === 'object') {
    const t = ctx.obj(target.objectId);
    if (!t) return;
    const tch = computeCharacteristics(ctx.state, t);
    if (!tch.isCreature && tch.types.includes('Planeswalker')) {
      // CR 120.3c: damage to a planeswalker removes that many loyalty counters (ADR-033).
      ctx.emit({ type: 'damageDealt', source, target, amount, combat, deathtouch, lifelink });
      addCounters(ctx, target.objectId, 'loyalty', -amount);
      if (lifelink && srcObj) changeLife(ctx, srcObj.controller, amount, 'gain');
      return;
    }
    if (!tch.isCreature) return; // battles: not modelled
    ctx.emit({ type: 'damageDealt', source, target, amount, combat, deathtouch, lifelink }, (d) => {
      const o = d.objects[target.objectId]!;
      o.damage += amount;
      if (deathtouch) o.deathtouched = true;
    });
  } else {
    const p = ctx.state.players[target.seat]!;
    if (p.lost) return;
    const commander = srcObj && isCommanderCard(ctx.state, srcObj.cardId) ? srcObj.cardId : null;
    ctx.emit(
      { type: 'damageDealt', source, target, amount, combat, deathtouch, lifelink, lifeAfter: p.life - amount },
      (d) => {
        const pl = d.players[target.seat]!;
        pl.life -= amount;
        pl.lifeLostThisTurn = (pl.lifeLostThisTurn ?? 0) + amount;
        if (combat && commander !== null) pl.commanderDamage[commander] = (pl.commanderDamage[commander] ?? 0) + amount;
      },
    );
  }
  if (lifelink && srcObj) changeLife(ctx, srcObj.controller, amount, 'gain');
}

export function tapObject(ctx: Ctx, objectId: ObjectId, tapped: boolean, manual = false): void {
  const o = ctx.obj(objectId);
  if (!o || o.tapped === tapped) return;
  // CR 122.1d: a stun counter is removed instead of untapping (ADR-041); the table's own gesture still untaps
  if (!tapped && !manual && (o.counters.stun ?? 0) > 0) {
    addCounters(ctx, objectId, 'stun', -1);
    return;
  }
  ctx.emit({ type: 'tapped', objectId, tapped, ...(manual ? { manual: true } : {}) }, (d) => {
    d.objects[objectId]!.tapped = tapped;
  });
}

export function addModifier(ctx: Ctx, objectId: ObjectId, mod: Omit<Modifier, 'id'>): Modifier | null {
  if (!ctx.obj(objectId)) return null;
  const modifier: Modifier = { ...mod, id: ctx.state.counters.modifier };
  ctx.emit({ type: 'modifierAdded', objectId, modifier }, (d) => {
    d.counters.modifier++;
    d.objects[objectId]!.modifiers.push(modifier);
  });
  return modifier;
}

export function removeModifier(ctx: Ctx, objectId: ObjectId, modifierId: number): void {
  const o = ctx.obj(objectId);
  const prior = o?.modifiers.find((m) => m.id === modifierId);
  if (!o || !prior) return;
  // the note lets the table tell a typed P/T correction from a pump, so the
  // correction does not dwell on the board
  ctx.emit({ type: 'modifierRemoved', objectId, modifierId, ...(prior.note ? { note: prior.note } : {}) }, (d) => {
    const obj = d.objects[objectId]!;
    obj.modifiers = obj.modifiers.filter((m) => m.id !== modifierId);
  });
}

export function addCounters(ctx: Ctx, objectId: ObjectId, counter: string, delta: number, manual = false, by?: Seat): void {
  const o = ctx.obj(objectId);
  if (!o || delta === 0) return;
  const total = Math.max(0, (o.counters[counter] ?? 0) + delta);
  ctx.emit({ type: 'countersChanged', objectId, counter, delta, total, ...(manual ? { manual: true } : {}) }, (d) => {
    const obj = d.objects[objectId]!;
    if (total === 0) delete obj.counters[counter];
    else obj.counters[counter] = total;
  });
  if (!manual && delta > 0 && o.zone === 'battlefield') {
    fireTriggers(ctx, { on: 'countersAdded', objectId, counter, player: by ?? o.controller, amount: delta });
  }
}

export function createToken(ctx: Ctx, controller: Seat, spec: TokenSpec, entryState: GameState = ctx.state): ObjectId | null {
  if (runawayStopped(ctx)) return null;
  if (objectCount(ctx.state) >= MAX_OBJECTS) {
    openLoopBreak(ctx, 'objects');
    return null;
  }
  const def = tokenToDefinition(spec);
  const cardId = ctx.state.counters.card;
  const objectId = ctx.state.counters.object;
  ctx.emit(
    {
      type: 'cardMoved',
      cardId,
      from: null,
      to: 'battlefield',
      oldObjectId: null,
      newObjectId: objectId,
      owner: controller,
      controller,
      reason: 'token',
    },
    (d) => {
      d.counters.card++;
      d.counters.object++;
      if (!d.defs[def.oracleId]) d.defs[def.oracleId] = def;
      d.cards[cardId] = { cardId, oracleId: def.oracleId, owner: controller, isToken: true };
      d.objects[objectId] = {
        objectId,
        cardId,
        zone: 'battlefield',
        controller,
        faceIndex: 0,
        tapped: false,
        summoningSick: spec.types.includes('Creature'),
        damage: 0,
        deathtouched: false,
        counters: {},
        modifiers: [],
        attacking: null,
        blocked: false,
        blocking: [],
        attachedTo: null,
        enteredTurn: d.turn.number,
      };
      // A batch shares its pre-entry battlefield; its tokens do not count one
      // another as permanents already controlled. Register the definition/card
      // for characteristic lookup without adding this object to that battlefield.
      const beforeEntry = { ...entryState, defs: d.defs, cards: d.cards };
      const entered = d.objects[objectId]!;
      const entry = entryTapped(beforeEntry, entered, controller);
      entered.counters = enteringCounters(beforeEntry, entered, controller, 0);
      entered.tapped = entry.tapped;
      if (entry.ask) d.entryChoices.push({ objectId, controller, ...(entry.forced ? { keepTapped: true as const } : {}) });
      d.battlefield.push(objectId);
    },
  );
  if (!ctx.obj(objectId)) return null;
  recordEntry(ctx, objectId);
  fireTriggers(ctx, { on: 'entersBattlefield', objectId });
  return objectId;
}

/** Remembers a permanent as it entered, for "if another Human entered the battlefield this turn" after it left. */
function recordEntry(ctx: Ctx, objectId: ObjectId): void {
  const o = ctx.obj(objectId)!;
  const record = { objectId, controller: o.controller, characteristics: computeCharacteristics(ctx.state, o), token: ctx.state.cards[o.cardId]?.isToken ?? false };
  ctx.set((d) => {
    d.enteredThisTurn = [...(d.enteredThisTurn ?? []), record];
  });
}

export function drawCards(ctx: Ctx, seat: Seat, n: number): void {
  for (let i = 0; i < n; i++) {
    const lib = ctx.state.zones[seat]!.library;
    if (lib.length === 0) {
      if (!ctx.state.players[seat]!.drewFromEmpty) {
        ctx.emit({ type: 'drewFromEmptyLibrary', seat }, (d) => {
          d.players[seat]!.drewFromEmpty = true;
        });
      }
      return;
    }
    moveCard(ctx, lib[0]!, 'hand', 'draw');
    const nth = (ctx.state.players[seat]!.cardsDrawnThisTurn ?? 0) + 1;
    ctx.set((d) => {
      d.players[seat]!.cardsDrawnThisTurn = nth;
    });
    fireTriggers(ctx, { on: 'cardDrawn', seat, nth });
  }
}

/** Top of library → graveyard, in library order. Emits `milled` once for the batch. */
export function millCards(ctx: Ctx, seat: Seat, n: number): ObjectId[] {
  const moved: ObjectId[] = [];
  for (let i = 0; i < n; i++) {
    const lib = ctx.state.zones[seat]!.library;
    if (lib.length === 0) break;
    moved.push(moveCard(ctx, lib[0]!, 'graveyard', 'mill'));
  }
  if (moved.length) ctx.emit({ type: 'milled', seat, objectIds: moved });
  return moved;
}

// ---------------------------------------------------------------------------
// Triggers
// ---------------------------------------------------------------------------

export type TriggerEvent =
  | { on: 'entersBattlefield'; objectId: ObjectId }
  | { on: 'dies'; cardId: CardId; controller: Seat; lastKnown: Characteristics; attached?: ObjectId[]; newObjectId?: ObjectId }
  | { on: 'beginningOfUpkeep' | 'beginningOfCombat' | 'endStep'; active: Seat }
  | { on: 'attacks'; attackers: ObjectId[] }
  // --- ADR-030 ------------------------------------------------------------
  /** every creature that dealt combat damage to a player in one damage step, at once (ADR-036) */
  | { on: 'dealsCombatDamage'; hits: { source: ObjectId; player: Seat; amount: number }[] }
  | { on: 'castSpell'; objectId: ObjectId; caster: Seat }
  | { on: 'sacrificed'; cardId: CardId; controller: Seat; lastKnown: Characteristics; token: boolean }
  | { on: 'leavesGraveyard'; objectId: ObjectId }
  // --- ADR-038 ------------------------------------------------------------
  | { on: 'leavesBattlefield'; cardId: CardId; controller: Seat; lastKnown: Characteristics; token: boolean }
  | { on: 'exiledFromLibrary'; owner: Seat }
  // --- ADR-040 ------------------------------------------------------------
  | { on: 'lifeGained'; player: Seat; amount: number }
  | { on: 'countersAdded'; objectId: ObjectId; counter: string; player: Seat; amount: number }
  | { on: 'putIntoGraveyard'; objectId: ObjectId }
  | { on: 'exiled'; objectId: ObjectId; from: Zone; owner: Seat }
  | { on: 'landPlayed'; objectId: ObjectId; from: Zone; seat: Seat }
  | { on: 'cardDrawn'; seat: Seat; nth: number };

export interface Holder {
  objectId: ObjectId | null;
  cardId: CardId;
  controller: Seat;
  name: string;
  /** the holder is the card that just died (its own "when this dies" triggers) */
  selfDying?: boolean;
  subject?: ObjectId | null;
  subjectPlayer?: Seat | null;
  abilityIndex?: number;
  amount?: number;
  batchKey?: number;
}

type Triggered = Extract<Ability, { kind: 'triggered' }>;

/** One firing of a trigger: who it is about. */
interface Firing {
  subject: ObjectId | null;
  subjectPlayer: Seat | null;
  amount?: number;
}

const once = (subject: ObjectId | null = null, subjectPlayer: Seat | null = null): Firing[] => [{ subject, subjectPlayer }];

/** A selector matched against an object wherever it is now (the selector's zone defaults to that zone). */
function matchesHere(state: GameState, objectId: ObjectId, sel: Selector, you: Seat, self: ObjectId | null): boolean {
  const o = state.objects[objectId];
  return !!o && matchesSelector(state, objectId, { ...sel, zone: sel.zone ?? o.zone }, you, self);
}

function byLastKnown(ev: { controller: Seat; lastKnown: Characteristics; token?: boolean }, sel: Selector, holder: Holder): boolean {
  if ((sel.zone ?? 'battlefield') !== 'battlefield') return false;
  if (sel.controller === 'you' && ev.controller !== holder.controller) return false;
  if (sel.controller === 'opponent' && ev.controller === holder.controller) return false;
  return matchesCharacteristics(ev.lastKnown, sel, false, ev.token ?? false);
}

/** A "one or more" zone trigger's eventAmount: this card's mana value, merged into the greatest of the event. */
function manaValueOfBatch(state: GameState, t: { oneOrMore?: true }, objectId: ObjectId): { amount?: number } {
  const o = state.objects[objectId];
  return t.oneOrMore && o ? { amount: computeCharacteristics(state, o).manaValue } : {};
}

/** The firings of `trig` for this event: none, one, or one per matching attacker (ADR-030). */
function firings(state: GameState, trig: Trigger, ev: TriggerEvent, holder: Holder): Firing[] {
  // Counter-placement and ETB abilities see the same entry and share its APNAP/order batch.
  // When the entry effect does not name a player, the entering object's controller puts the counters (CR 122.6a).
  if (ev.on === 'entersBattlefield' && trig.on === 'countersAdded') {
    const o = state.objects[ev.objectId];
    const amount = o?.counters[trig.counter] ?? 0;
    return o && amount > 0 ? firings(state, trig, { on: 'countersAdded', objectId: ev.objectId, counter: trig.counter, player: o.controller, amount }, holder) : [];
  }
  if (trig.on !== ev.on) return [];
  switch (ev.on) {
    case 'entersBattlefield': {
      const t = trig as Extract<Trigger, { on: 'entersBattlefield' }>;
      const hit = t.which === 'self' ? holder.objectId === ev.objectId : matchesSelector(state, ev.objectId, t.which, holder.controller, holder.objectId);
      return hit ? once(ev.objectId) : [];
    }
    case 'dies': {
      const t = trig as Extract<Trigger, { on: 'dies' }>;
      // subject: the card where it went (graveyard); subjectPlayer: who controlled it (ADR-035);
      // eventAmount: its last known power, "damage equal to its power" (ADR-041)
      const subject = ev.newObjectId ?? null;
      const died = [{ subject, subjectPlayer: ev.controller, amount: Math.max(0, ev.lastKnown.power ?? 0) }];
      if (t.which === 'self') return holder.selfDying === true ? died : [];
      if (holder.selfDying) return [];
      // "Whenever equipped creature dies": the dying object carried this permanent (ADR-035)
      if (t.which.hostOfSelf) return holder.objectId !== null && (ev.attached ?? []).includes(holder.objectId) ? died : [];
      return byLastKnown(ev, t.which, holder) ? died : [];
    }
    case 'beginningOfUpkeep':
    case 'beginningOfCombat':
    case 'endStep': {
      const t = trig as Extract<Trigger, { whose: 'you' | 'each' | 'opponents' }>;
      const mine = holder.controller === ev.active;
      return t.whose === 'each' || (t.whose === 'you' ? mine : !mine) ? once(null, ev.active) : [];
    }
    case 'attacks': {
      const t = trig as Extract<Trigger, { on: 'attacks' }>;
      if (t.which === 'self') return holder.objectId !== null && ev.attackers.includes(holder.objectId) ? once(holder.objectId) : [];
      if ('oneOrMore' in t.which) {
        const sel = t.which.oneOrMore;
        const hits = ev.attackers.filter((id) => matchesSelector(state, id, sel, holder.controller, holder.objectId));
        if (!t.which.perDefender) return hits.length ? once() : [];
        // "Whenever you attack a player with one or more …": once per player attacked
        const defenders = [...new Set(hits.map((id) => state.objects[id]!.attacking!))];
        return defenders.map((seat) => ({ subject: null, subjectPlayer: seat }));
      }
      const sel = t.which;
      return ev.attackers
        .filter((id) => matchesSelector(state, id, sel, holder.controller, holder.objectId))
        .map((id) => ({ subject: id, subjectPlayer: state.objects[id]?.attacking ?? null }));
    }
    case 'dealsCombatDamage': {
      const t = trig as Extract<Trigger, { on: 'dealsCombatDamage' }>;
      const which = t.which;
      if (which !== 'self' && 'oneOrMore' in which) {
        // "Whenever one or more creatures you control deal combat damage to a player": once per damage step
        const hits = ev.hits.filter((h) => matchesSelector(state, h.source, which.oneOrMore, holder.controller, holder.objectId));
        if (!hits.length) return [];
        const player = hits.every((h) => h.player === hits[0]!.player) ? hits[0]!.player : null;
        return [{ subject: null, subjectPlayer: player, amount: hits.reduce((n, h) => n + h.amount, 0) }];
      }
      return ev.hits
        .filter((h) => (which === 'self' ? holder.objectId === h.source : matchesSelector(state, h.source, which, holder.controller, holder.objectId)))
        .map((h) => ({ subject: h.source, subjectPlayer: h.player, amount: h.amount }));
    }
    case 'castSpell': {
      const t = trig as Extract<Trigger, { on: 'castSpell' }>;
      if (t.by === 'you' && ev.caster !== holder.controller) return [];
      if (t.by === 'opponent' && ev.caster === holder.controller) return [];
      return matchesHere(state, ev.objectId, t.which, holder.controller, holder.objectId) ? once(ev.objectId, ev.caster) : [];
    }
    case 'sacrificed': {
      const t = trig as Extract<Trigger, { on: 'sacrificed' }>;
      return byLastKnown(ev, t.which, holder) ? once(null, ev.controller) : [];
    }
    case 'leavesBattlefield': {
      const t = trig as Extract<Trigger, { on: 'leavesBattlefield' }>;
      return byLastKnown(ev, t.which, holder) ? once(null, ev.controller) : [];
    }
    case 'exiledFromLibrary':
      return ev.owner === holder.controller ? once(null, ev.owner) : [];
    case 'cardDrawn': {
      const t = trig as Extract<Trigger, { on: 'cardDrawn' }>;
      const mine = ev.seat === holder.controller;
      if (t.nth !== ev.nth || (t.whose === 'you' && !mine) || (t.whose === 'opponents' && mine)) return [];
      return once(null, ev.seat);
    }
    case 'lifeGained':
      return ev.player === holder.controller ? [{ subject: null, subjectPlayer: ev.player, amount: ev.amount }] : [];
    case 'countersAdded': {
      const t = trig as Extract<Trigger, { on: 'countersAdded' }>;
      if (t.counter !== ev.counter || ev.amount <= 0) return [];
      if (t.by === 'you' && ev.player !== holder.controller) return [];
      if (t.by === 'opponent' && ev.player === holder.controller) return [];
      const hit = t.which === 'self' ? holder.objectId === ev.objectId : matchesSelector(state, ev.objectId, t.which, holder.controller, holder.objectId);
      return hit ? [{ subject: ev.objectId, subjectPlayer: ev.player, amount: ev.amount }] : [];
    }
    case 'putIntoGraveyard': {
      const t = trig as Extract<Trigger, { on: 'putIntoGraveyard' }>;
      if (!matchesSelector(state, ev.objectId, { ...t.which, zone: 'graveyard' }, holder.controller, holder.objectId)) return [];
      return [{ subject: ev.objectId, subjectPlayer: state.objects[ev.objectId]?.controller ?? null, ...manaValueOfBatch(state, t, ev.objectId) }];
    }
    case 'exiled': {
      const t = trig as Extract<Trigger, { on: 'exiled' }>;
      if (ev.owner !== holder.controller || !t.from.includes(ev.from)) return [];
      return [{ subject: ev.objectId, subjectPlayer: ev.owner, ...manaValueOfBatch(state, t, ev.objectId) }];
    }
    case 'landPlayed': {
      const t = trig as Extract<Trigger, { on: 'landPlayed' }>;
      return ev.seat === holder.controller && (!t.from || t.from === ev.from) ? once(ev.objectId, ev.seat) : [];
    }
    case 'leavesGraveyard': {
      const t = trig as Extract<Trigger, { on: 'leavesGraveyard' }>;
      const o = state.objects[ev.objectId];
      if (!o) return [];
      const owner = state.cards[o.cardId]!.owner;
      if (t.which.controller === 'you' && owner !== holder.controller) return [];
      if (t.which.controller === 'opponent' && owner === holder.controller) return [];
      if (!matchesCharacteristics(computeCharacteristics(state, o), t.which, o.tapped, false)) return [];
      return [{ subject: ev.objectId, subjectPlayer: owner, ...manaValueOfBatch(state, t, ev.objectId) }];
    }
  }
}

/**
 * Collects matching triggered abilities in APNAP order (timestamp order within
 * a seat). Same-controller triggers found here are contiguous after that sort,
 * so they're grouped into one `TriggerBatch`; a batch of >1 needs a `kind:
 * 'order'` decision (CR 603.3b) before anything in it stacks or queues for a
 * target — `turn.ts`'s `drainTriggers` (called from `requestPriority`) is
 * where that actually happens, this only enqueues the batches. An intervening
 * "if" (CR 603.4) that is false right now means it never triggered at all.
 */
export function fireTriggers(ctx: Ctx, ev: TriggerEvent, additional: { holder: Holder; ability: Triggered }[] = []): void {
  if (runawayStopped(ctx)) return;
  // Table mode: no card triggers — the table reads the card and does it by hand.
  if (ctx.state.play === 'table') return;
  const state = ctx.state;
  const found = [...additional];

  const onceMarks: { objectId: ObjectId; abilityIndex: number }[] = [];
  const consider = (holder: Holder, abilities: Ability[], zone: 'battlefield' | 'graveyard' = 'battlefield') => {
    abilities.forEach((ab, abilityIndex) => {
      if (ab.kind !== 'triggered') return;
      if ((ab.zone ?? 'battlefield') !== zone && !holder.selfDying) return;
      const batched = (ab.trigger.on === 'putIntoGraveyard' || ab.trigger.on === 'leavesGraveyard' || ab.trigger.on === 'exiled') && ab.trigger.oneOrMore;
      if (batched && mergeIntoQueued(ctx, holder, abilityIndex, firings(state, ab.trigger, ev, holder))) return;
      const holderObj = holder.objectId !== null ? state.objects[holder.objectId] : undefined;
      if (ab.oncePerTurn && holderObj?.triggeredTurn?.[abilityIndex] === state.turn.number) return;
      for (const f of firings(state, ab.trigger, ev, holder)) {
        const amount = f.amount !== undefined ? { amount: f.amount } : {};
        const env = { controller: holder.controller, self: holder.objectId, targets: [], x: 0, subject: f.subject, subjectPlayer: f.subjectPlayer, ...amount };
        if (ab.condition && !evalCondition(state, ab.condition, env)) continue;
        if (ab.onlyIf && !evalCondition(state, ab.onlyIf, env)) continue;
        const batch = batched ? { batchKey: ctx.moveBatch } : {};
        found.push({ holder: { ...holder, subject: f.subject, subjectPlayer: f.subjectPlayer, abilityIndex, ...amount, ...batch }, ability: ab });
        if (ab.oncePerTurn) {
          if (holder.objectId !== null) onceMarks.push({ objectId: holder.objectId, abilityIndex });
          break;
        }
      }
    });
  };

  if (ev.on === 'dies') {
    const card = state.cards[ev.cardId]!;
    const def = state.defs[card.oracleId];
    const script = def?.faces[0]?.script;
    if (def && script) {
      consider({ objectId: null, cardId: ev.cardId, controller: ev.controller, name: def.name, selfDying: true }, script.abilities);
    }
  }
  for (const id of state.battlefield) {
    const holder = state.objects[id];
    if (!holder) continue;
    if (holder.modifiers.some((m) => m.flags?.includes('losesAbilities'))) continue;
    const face = faceOf(state, holder);
    if (!face.script) continue;
    consider({ objectId: id, cardId: holder.cardId, controller: holder.controller, name: face.name }, face.script.abilities);
  }
  // Abilities that work from the graveyard (ADR-035: Bloodghast's landfall).
  for (const z of state.zones) {
    for (const id of z.graveyard) {
      const card = state.objects[id];
      if (!card) continue;
      const face = faceOf(state, card);
      if (!face.script?.abilities.some((a) => a.kind === 'triggered' && a.zone === 'graveyard')) continue;
      consider({ objectId: id, cardId: card.cardId, controller: state.cards[card.cardId]!.owner, name: face.name }, face.script.abilities, 'graveyard');
    }
  }
  if (onceMarks.length) {
    const turn = state.turn.number;
    ctx.set((d) => {
      for (const m of onceMarks) {
        const o = d.objects[m.objectId];
        if (o) o.triggeredTurn = { ...(o.triggeredTurn ?? {}), [m.abilityIndex]: turn };
      }
    });
  }
  // An emblem's abilities trigger from the command zone; it has no card, so a negative id stands in (ADR-032).
  for (const emblem of state.emblems) {
    if (emblem.script && !state.players[emblem.controller]?.lost) {
      consider({ objectId: null, cardId: -emblem.id, controller: emblem.controller, name: emblem.name }, emblem.script.abilities);
    }
  }
  queueTriggers(ctx, found);
}

/**
 * Runs `act`, a sacrifice that may not happen ("you may sacrifice … When you
 * do"). If it does, the reflexive trigger joins the triggers that action
 * caused so their controllers order them together (CR 603.12, 603.3b).
 */
export function withReflexiveTrigger(ctx: Ctx, reflexive: { holder: Holder; ability: Triggered }, act: () => boolean): void {
  const batchStart = ctx.state.triggerBatches.length;
  if (!act() || runawayStopped(ctx)) return;
  const found = ctx.state.triggerBatches.slice(batchStart).flatMap(batch =>
    batch.items.map(({ ability, ...holder }) => ({ holder, ability })),
  );
  ctx.set(d => { d.triggerBatches.splice(batchStart); });
  queueTriggers(ctx, [...found, reflexive]);
}

/** CR 603.8: battlefield state triggers whose condition holds and that have no instance waiting, queued or on the stack. */
export function fireStateTriggers(ctx: Ctx): void {
  if (runawayStopped(ctx)) return;
  if (ctx.state.play === 'table') return;
  const state = ctx.state;
  const live = (cardId: number, abilityIndex: number) =>
    state.triggerBatches.some(b => b.items.some(i => i.cardId === cardId && i.abilityIndex === abilityIndex)) ||
    state.stack.some(i => i.kind === 'triggered' && i.cardId === cardId && i.abilityIndex === abilityIndex) ||
    (state.pending?.kind === 'targets' && state.pending.context.kind === 'trigger' &&
      state.pending.context.cardId === cardId && state.pending.context.abilityIndex === abilityIndex) ||
    (state.resolution?.finish.kind === 'ability' && state.resolution.finish.cardId === cardId && state.resolution.env.abilityIndex === abilityIndex);
  const found: { holder: Holder; ability: Triggered }[] = [];
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.modifiers.some((m) => m.flags?.includes('losesAbilities'))) continue;
    const face = faceOf(state, o);
    face.script?.abilities.forEach((ab, abilityIndex) => {
      if (ab.kind !== 'triggered' || ab.trigger.on !== 'state' || live(o.cardId, abilityIndex)) return;
      if (!evalCondition(state, ab.trigger.condition, { controller: o.controller, self: id, targets: [], x: 0 })) return;
      found.push({ holder: { objectId: id, cardId: o.cardId, controller: o.controller, name: face.name, abilityIndex }, ability: ab });
    });
  }
  queueTriggers(ctx, found);
}

/**
 * A later card of the same "one or more" event: the trigger already waiting
 * for it absorbs the card (greatest mana value) instead of triggering again.
 */
function mergeIntoQueued(ctx: Ctx, holder: Holder, abilityIndex: number, fs: Firing[]): boolean {
  if (!fs.length) return false;
  const key = ctx.moveBatch;
  const same = (item: QueuedTrigger) =>
    item.batchKey === key && item.abilityIndex === abilityIndex && item.cardId === holder.cardId && item.objectId === holder.objectId;
  if (!ctx.state.triggerBatches.some(b => b.items.some(same))) return false;
  const amount = Math.max(...fs.map(f => f.amount ?? 0));
  ctx.set(d => {
    for (const b of d.triggerBatches) for (const item of b.items) if (same(item)) item.amount = Math.max(item.amount ?? 0, amount);
  });
  return true;
}

/** APNAP: one batch per controller, starting with the active player (CR 603.3b). */
function queueTriggers(ctx: Ctx, found: { holder: Holder; ability: Triggered }[]): void {
  if (found.length === 0) return;
  const state = ctx.state;
  const n = state.players.length;
  const order = (seat: Seat) => (seat - state.turn.active + n) % n;
  found.sort((a, b) => order(a.holder.controller) - order(b.holder.controller));

  let i = 0;
  while (i < found.length) {
    let j = i + 1;
    while (j < found.length && found[j]!.holder.controller === found[i]!.holder.controller) j++;
    const controller = found[i]!.holder.controller;
    const items: QueuedTrigger[] = found.slice(i, j).map(({ holder, ability }) => ({
      objectId: holder.objectId,
      cardId: holder.cardId,
      controller: holder.controller,
      name: holder.name,
      ability,
      subject: holder.subject ?? null,
      subjectPlayer: holder.subjectPlayer ?? null,
      ...(holder.abilityIndex !== undefined ? { abilityIndex: holder.abilityIndex } : {}),
      ...(holder.amount !== undefined ? { amount: holder.amount } : {}),
      ...(holder.batchKey !== undefined ? { batchKey: holder.batchKey } : {}),
    }));
    const room = MAX_TRIGGER_ITEMS - triggerItemCount(ctx.state);
    if (room <= 0) {
      openLoopBreak(ctx, 'triggers');
      return;
    }
    const capped = items.length > room ? items.slice(0, room) : items;
    ctx.set((d) => {
      d.triggerBatches.push({ controller, items: capped, ordered: capped.length === 1 });
    });
    if (capped.length < items.length) {
      openLoopBreak(ctx, 'triggers');
      return;
    }
    i = j;
  }
}

export function pushTrigger(
  ctx: Ctx,
  holder: Holder,
  effect: Effect,
  targetSpecs: TargetSpec[] = [],
  targets: Target[] = [],
  condition?: Condition,
): void {
  if (runawayStopped(ctx)) return;
  if (ctx.state.stack.length >= MAX_STACK) {
    openLoopBreak(ctx, 'stack');
    return;
  }
  const stackId = ctx.state.counters.stackItem;
  const description = describeEffect(effect);
  ctx.emit(
    {
      type: 'triggerPushed',
      stackId,
      sourceObjectId: holder.objectId,
      sourceCardId: holder.cardId,
      name: holder.name,
      controller: holder.controller,
      description,
      targets,
    },
    (d) => {
      d.counters.stackItem++;
      d.stack.push({
        stackId,
        kind: 'triggered',
        controller: holder.controller,
        name: holder.name,
        description,
        objectId: holder.objectId,
        cardId: holder.cardId,
        scripted: true,
        permanent: false,
        effect,
        targetSpecs,
        targets,
        x: 0, // a trigger has no cost, so no X (ADR-025)
        subject: holder.subject ?? null,
        subjectPlayer: holder.subjectPlayer ?? null,
        ...(condition ? { condition } : {}),
        ...(holder.abilityIndex !== undefined ? { abilityIndex: holder.abilityIndex } : {}),
        ...(holder.amount !== undefined ? { amount: holder.amount } : {}),
      });
      d.turn.passed = [];
    },
  );
}
