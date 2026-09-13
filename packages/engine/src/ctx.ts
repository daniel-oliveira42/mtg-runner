/**
 * Ctx accumulates `steps`: one {event, state} pair per semantic event. Each
 * event is one Immer `produce`, so the state after every event is retained
 * (structural sharing makes this cheap). The UI renders steps[i].state while
 * playing steps[i].event — never the final state ahead of the queue.
 */
import { produce, type Draft } from 'immer';
import type { GameState, GameObject, Modifier, QueuedTrigger, Target, Zone } from './state';
import type { GameEvent, MoveReason } from './events';
import type { CardId, ObjectId, Seat } from './ids';
import type { Ability, Condition, Effect, Selector, TargetSpec, Trigger } from './effects';
import type { TokenSpec } from './cards';
import { tokenToDefinition } from './cards';
import {
  computeCharacteristics,
  faceOf,
  matchesCharacteristics,
  matchesSelector,
  type Characteristics,
} from './characteristics';
import { describeEffect } from './effects';
import { envFor, evalCondition } from './conditions';

export interface Step {
  event: GameEvent;
  state: GameState;
}

export class Ctx {
  steps: Step[] = [];
  constructor(public state: GameState) {}

  emit(event: GameEvent, mutate?: (d: Draft<GameState>) => void): void {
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

export function nextAliveAfter(state: GameState, seat: Seat): Seat {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const s = (seat + i) % n;
    if (!state.players[s]!.lost) return s;
  }
  return seat;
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
    enteredFrom?: Zone;
    /** enter with this face up — "return it transformed" (ADR-032) */
    faceIndex?: number;
  } = {},
): ObjectId {
  const obj = ctx.obj(objectId);
  if (!obj) throw new Error(`no object ${objectId}`);
  const card = ctx.state.cards[obj.cardId]!;
  const from = obj.zone;
  const newId = ctx.state.counters.object;
  const controller = to === 'battlefield' ? (opts.controller ?? obj.controller) : card.owner;
  const lastKnown = from === 'battlefield' ? computeCharacteristics(ctx.state, obj) : null;
  const ceased = card.isToken && to !== 'battlefield';
  const enteringIsCreature = to === 'battlefield' && computeCharacteristics(ctx.state, obj).isCreature;
  const entry = to === 'battlefield' ? entryTapped(ctx.state, obj, controller) : { tapped: false, ask: false };
  // CR 711.8: a double-faced card enters with its front face up unless told otherwise.
  const faceIndex = to === 'battlefield' || to === 'stack' ? (opts.faceIndex ?? 0) : 0;
  const loyalty = to === 'battlefield' ? startingLoyalty(ctx.state, obj, faceIndex) : null;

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
    },
    (d) => {
      d.counters.object++;
      removeFromZone(d, obj);
      delete d.objects[objectId];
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
          ...(to === 'exile' && opts.faceDown ? { faceDown: true } : {}),
          enteredFrom: opts.enteredFrom ?? from,
          summoningSick: enteringIsCreature,
          damage: 0,
          deathtouched: false,
          // CR 306.5b: a planeswalker enters with its printed loyalty in loyalty counters (ADR-033).
          counters: loyalty !== null ? { loyalty } : {},
          modifiers: [],
          attacking: null,
          blocked: false,
          blocking: [],
          attachedTo: null,
          enteredTurn: d.turn.number,
        };
        addToZone(d, newId, to, card.owner, opts.position ?? 'top');
        if (entry.ask) d.entryChoices.push({ objectId: newId, controller });
      }
    },
  );

  if (to === 'battlefield') fireTriggers(ctx, { on: 'entersBattlefield', objectId: newId });
  if (from === 'graveyard' && !ceased) fireTriggers(ctx, { on: 'leavesGraveyard', objectId: newId });
  if (from === 'battlefield' && to === 'graveyard' && lastKnown) {
    fireTriggers(ctx, { on: 'dies', cardId: obj.cardId, controller: obj.controller, lastKnown });
  }
  return newId;
}

/** The loyalty a permanent enters with, if that face is a planeswalker (ADR-033). */
function startingLoyalty(state: GameState, obj: GameObject, faceIndex: number): number | null {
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
function entryTapped(state: GameState, obj: GameObject, controller: Seat): { tapped: boolean; ask: boolean } {
  const def = state.defs[state.cards[obj.cardId]!.oracleId];
  const ab = def?.faces[0]?.script?.abilities.find((a) => a.kind === 'entersTapped');
  if (!ab || ab.kind !== 'entersTapped') return { tapped: false, ask: false };
  if (ab.unless && evalCondition(state, ab.unless, envFor(controller, null))) return { tapped: false, ask: false };
  return { tapped: true, ask: ab.orPayLife !== undefined || ab.orReveal !== undefined };
}

/** Destroy/SBA death with the M0 commander replacement: commanders go back to the command zone automatically. */
export function putInGraveyardOrCommandZone(ctx: Ctx, objectId: ObjectId, reason: MoveReason): void {
  const obj = ctx.obj(objectId);
  if (!obj) return;
  if (reason === 'sacrifice' && obj.zone === 'battlefield') {
    const lastKnown = computeCharacteristics(ctx.state, obj);
    const sacrificed = { on: 'sacrificed' as const, cardId: obj.cardId, controller: obj.controller, lastKnown, token: !!ctx.state.cards[obj.cardId]?.isToken };
    moveOrReturn(ctx, obj, objectId, reason);
    fireTriggers(ctx, sacrificed);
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
    d.players[seat]!.life += delta;
  });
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
        if (combat && commander !== null) pl.commanderDamage[commander] = (pl.commanderDamage[commander] ?? 0) + amount;
      },
    );
  }
  if (lifelink && srcObj) changeLife(ctx, srcObj.controller, amount, 'gain');
}

export function tapObject(ctx: Ctx, objectId: ObjectId, tapped: boolean, manual = false): void {
  const o = ctx.obj(objectId);
  if (!o || o.tapped === tapped) return;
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
  if (!o || !o.modifiers.some((m) => m.id === modifierId)) return;
  ctx.emit({ type: 'modifierRemoved', objectId, modifierId }, (d) => {
    const obj = d.objects[objectId]!;
    obj.modifiers = obj.modifiers.filter((m) => m.id !== modifierId);
  });
}

export function addCounters(ctx: Ctx, objectId: ObjectId, counter: string, delta: number, manual = false): void {
  const o = ctx.obj(objectId);
  if (!o || delta === 0) return;
  const total = Math.max(0, (o.counters[counter] ?? 0) + delta);
  ctx.emit({ type: 'countersChanged', objectId, counter, delta, total, ...(manual ? { manual: true } : {}) }, (d) => {
    const obj = d.objects[objectId]!;
    if (total === 0) delete obj.counters[counter];
    else obj.counters[counter] = total;
  });
}

export function createToken(ctx: Ctx, controller: Seat, spec: TokenSpec): ObjectId {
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
      d.battlefield.push(objectId);
    },
  );
  fireTriggers(ctx, { on: 'entersBattlefield', objectId });
  return objectId;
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
  | { on: 'dies'; cardId: CardId; controller: Seat; lastKnown: Characteristics }
  | { on: 'beginningOfUpkeep' | 'beginningOfCombat' | 'endStep'; active: Seat }
  | { on: 'attacks'; attackers: ObjectId[] }
  // --- ADR-030 ------------------------------------------------------------
  | { on: 'dealsCombatDamage'; source: ObjectId; player: Seat }
  | { on: 'castSpell'; objectId: ObjectId; caster: Seat }
  | { on: 'sacrificed'; cardId: CardId; controller: Seat; lastKnown: Characteristics; token: boolean }
  | { on: 'leavesGraveyard'; objectId: ObjectId };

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
}

type Triggered = Extract<Ability, { kind: 'triggered' }>;

/** One firing of a trigger: who it is about. */
interface Firing {
  subject: ObjectId | null;
  subjectPlayer: Seat | null;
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

/** The firings of `trig` for this event: none, one, or one per matching attacker (ADR-030). */
function firings(state: GameState, trig: Trigger, ev: TriggerEvent, holder: Holder): Firing[] {
  if (trig.on !== ev.on) return [];
  switch (ev.on) {
    case 'entersBattlefield': {
      const t = trig as Extract<Trigger, { on: 'entersBattlefield' }>;
      const hit = t.which === 'self' ? holder.objectId === ev.objectId : matchesSelector(state, ev.objectId, t.which, holder.controller, holder.objectId);
      return hit ? once(ev.objectId) : [];
    }
    case 'dies': {
      const t = trig as Extract<Trigger, { on: 'dies' }>;
      if (t.which === 'self') return holder.selfDying === true ? once() : [];
      if (holder.selfDying) return [];
      return byLastKnown(ev, t.which, holder) ? once() : [];
    }
    case 'beginningOfUpkeep':
    case 'beginningOfCombat':
    case 'endStep': {
      const t = trig as Extract<Trigger, { whose: 'you' | 'each' }>;
      return t.whose === 'each' || holder.controller === ev.active ? once(null, ev.active) : [];
    }
    case 'attacks': {
      const t = trig as Extract<Trigger, { on: 'attacks' }>;
      if (t.which === 'self') return holder.objectId !== null && ev.attackers.includes(holder.objectId) ? once(holder.objectId) : [];
      if ('oneOrMore' in t.which) {
        const sel = t.which.oneOrMore;
        return ev.attackers.some((id) => matchesSelector(state, id, sel, holder.controller, holder.objectId)) ? once() : [];
      }
      const sel = t.which;
      return ev.attackers
        .filter((id) => matchesSelector(state, id, sel, holder.controller, holder.objectId))
        .map((id) => ({ subject: id, subjectPlayer: state.objects[id]?.attacking ?? null }));
    }
    case 'dealsCombatDamage': {
      const t = trig as Extract<Trigger, { on: 'dealsCombatDamage' }>;
      const hit = t.which === 'self' ? holder.objectId === ev.source : matchesSelector(state, ev.source, t.which, holder.controller, holder.objectId);
      return hit ? once(ev.source, ev.player) : [];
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
    case 'leavesGraveyard': {
      const t = trig as Extract<Trigger, { on: 'leavesGraveyard' }>;
      const o = state.objects[ev.objectId];
      if (!o) return [];
      const owner = state.cards[o.cardId]!.owner;
      if (t.which.controller === 'you' && owner !== holder.controller) return [];
      if (t.which.controller === 'opponent' && owner === holder.controller) return [];
      return matchesCharacteristics(computeCharacteristics(state, o), t.which, o.tapped, false) ? once(ev.objectId, owner) : [];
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
export function fireTriggers(ctx: Ctx, ev: TriggerEvent): void {
  const state = ctx.state;
  const found: { holder: Holder; ability: Triggered }[] = [];

  const consider = (holder: Holder, abilities: Ability[]) => {
    abilities.forEach((ab, abilityIndex) => {
      if (ab.kind !== 'triggered') return;
      for (const f of firings(state, ab.trigger, ev, holder)) {
        const env = { controller: holder.controller, self: holder.objectId, targets: [], x: 0, subject: f.subject, subjectPlayer: f.subjectPlayer };
        if (ab.condition && !evalCondition(state, ab.condition, env)) continue;
        found.push({ holder: { ...holder, subject: f.subject, subjectPlayer: f.subjectPlayer, abilityIndex }, ability: ab });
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
  // An emblem's abilities trigger from the command zone; it has no card, so a negative id stands in (ADR-032).
  for (const emblem of state.emblems) {
    if (emblem.script && !state.players[emblem.controller]?.lost) {
      consider({ objectId: null, cardId: -emblem.id, controller: emblem.controller, name: emblem.name }, emblem.script.abilities);
    }
  }
  if (found.length === 0) return;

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
    }));
    ctx.set((d) => {
      d.triggerBatches.push({ controller, items, ordered: items.length === 1 });
    });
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
      });
      d.turn.passed = [];
    },
  );
}
