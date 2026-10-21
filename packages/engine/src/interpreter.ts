/**
 * The effect interpreter. Effects run from a QUEUE, not a call stack (ADR-030):
 * an effect that needs a player to decide (search, sacrifice, discard, scry,
 * "you may pay") parks the rest of the queue in `GameState.resolution`, opens
 * the decision and returns. The decision's answer applies its part and the
 * queue picks up exactly where it stopped — so a resolution is plain JSON,
 * interruptible, and replays from the action log like everything else.
 */
import type { Draft } from 'immer';
import { attachmentWouldCycle } from './attachments';
import type { GameObject, GameState, Resolution, Target } from './state';
import type { Effect, Selector, TargetSpec } from './effects';
import type { ArrangeDestination, Choice, DecisionRequest } from './decisions';
import type { ObjectId, Seat } from './ids';
import { copiedOracleId, formatManaCost, parseManaCost, type ManaCost, type TokenSpec } from './cards';
import { computeCharacteristics, faceOf, matchesSelector } from './characteristics';
import { anyRefs, envFor, evalCondition, objectRefs, playerRefs, resolveAmount, zoneObjects, type Env } from './conditions';
import {
  addCounters,
  addModifier,
  aliveSeats,
  changeLife,
  changeMana,
  createToken,
  dealDamage,
  drawCards,
  fireTriggers,
  isCommanderCard,
  millCards,
  moveCard,
  openLoopBreak,
  putInGraveyardOrCommandZone,
  spendFloating,
  tapObject,
  withReflexiveTrigger,
  type Ctx,
  type Holder,
} from './ctx';
import { nextInt, shuffleInPlace } from './rng';
import type { CostPicks } from './costs';
import { shuffleLibrary } from './library';
import { floatingSpend, manaSideEffectOf, manaSideEffects, manaSources, planPayment } from './options';
import { isLoopBreakPending, MAX_RESOLUTION_STEPS } from './runaway';
export type { Env };

/**
 * Runs an effect that can never stop for a decision (a mana ability's side
 * effect, ADR-028) to completion. Asking effects are refused at install time
 * there (`effectAsks`), so reaching one here is an engine bug.
 */
export function runEffect(ctx: Ctx, effect: Effect, env: Env): void {
  const queue: Effect[] = [effect];
  let steps = 0;
  while (queue.length) {
    if (isLoopBreakPending(ctx.state) || ctx.state.over) return;
    if (++steps > MAX_RESOLUTION_STEPS) {
      openLoopBreak(ctx, 'resolution');
      return;
    }
    const e = queue.shift()!;
    const step = runOne(ctx, e, env);
    if (step.kind === 'expand') queue.unshift(...step.effects);
    else if (step.kind === 'ask') throw new Error(`effect ${e.op} cannot ask for a decision here`);
  }
}

type StepResult = { kind: 'done' } | { kind: 'expand'; effects: Effect[] } | { kind: 'ask'; decision: DecisionRequest; park?: Effect };

/** Starts resolving `effects` for a stack item; `true` when it finished without stopping. */
export function startResolution(ctx: Ctx, env: Env, effect: Effect | null, finish: Resolution['finish']): boolean {
  ctx.set((d) => {
    d.resolution = { env, queue: effect ? [effect] : [], finish };
  });
  return continueResolution(ctx);
}

/**
 * Runs the parked queue until it empties (then finishes the stack item and
 * clears `resolution`: returns true) or an effect asks (returns false with
 * `pending` set).
 */
export function continueResolution(ctx: Ctx): boolean {
  let steps = 0;
  for (;;) {
    if (isLoopBreakPending(ctx.state) || ctx.state.over) return false;
    if (++steps > MAX_RESOLUTION_STEPS) {
      openLoopBreak(ctx, 'resolution');
      return false;
    }
    const r = ctx.state.resolution;
    if (!r) return true;
    const next = r.queue[0];
    if (!next) break;
    ctx.set((d) => {
      d.resolution!.queue.shift();
    });
    ctx.beginMoveBatch();
    const step = runOne(ctx, next, ctx.state.resolution!.env);
    if (step.kind === 'expand') {
      ctx.set((d) => {
        d.resolution!.queue.unshift(...(step.effects as Effect[]));
      });
    } else if (step.kind === 'ask') {
      const open = (d: Draft<GameState>) => {
        if (step.park) d.resolution!.pendingEffect = step.park;
        d.pending = { ...step.decision, id: d.counters.decision++ } as DecisionRequest;
      };
      const dec = step.decision;
      // Library cards are granted through the projection of an event's state (ADR-029).
      if (dec.kind === 'librarySearch' || dec.kind === 'arrangeTop') {
        const look = dec.kind === 'librarySearch' ? 'search' : 'top';
        ctx.emit({ type: 'libraryOpened', seat: dec.seat, player: dec.player, look, count: dec.cards.length }, open);
      } else {
        ctx.set(open);
      }
      return false;
    }
  }
  const finish = ctx.state.resolution!.finish;
  ctx.set((d) => {
    d.resolution = null;
  });
  if (finish.kind === 'spell') {
    if (ctx.obj(finish.objectId)?.zone === 'stack') moveCard(ctx, finish.objectId, 'graveyard', 'resolve');
    ctx.emit({ type: 'spellResolved', stackId: finish.stackId, name: finish.name, controller: finish.controller });
  } else {
    ctx.emit({ type: 'abilityResolved', stackId: finish.stackId, name: finish.name, controller: finish.controller });
  }
  return true;
}

const setChosen = (ctx: Ctx, chosen: ObjectId[]) =>
  ctx.set((d) => {
    if (d.resolution) d.resolution.env.chosen = chosen;
  });

/** Before a target leaves, keep what later effects of the same resolution may still ask about it (CR 608.2h, ADR-036). */
function rememberTargets(ctx: Ctx, ids: ObjectId[], env: Env): void {
  const known: NonNullable<Env['lastKnown']> = {};
  for (const id of ids) {
    const o = ctx.state.objects[id];
    if (!o || !env.targets.some((t) => t.kind === 'object' && t.objectId === id)) continue;
    const ch = computeCharacteristics(ctx.state, o);
    known[id] = { controller: o.controller, power: Math.max(0, ch.power ?? 0), manaValue: ch.manaValue };
  }
  if (!Object.keys(known).length) return;
  // a resolution's env lives in (frozen) state and is re-read per effect; a bare runEffect env is ours to update
  if (!Object.isFrozen(env)) env.lastKnown = { ...(env.lastKnown ?? {}), ...known };
  ctx.set((d) => {
    if (d.resolution) d.resolution.env.lastKnown = { ...(d.resolution.env.lastKnown ?? {}), ...known };
  });
}

const indestructible = (state: GameState, id: ObjectId): boolean => {
  const o = state.objects[id];
  return !!o && o.zone === 'battlefield' && computeCharacteristics(state, o).keywords.includes('indestructible');
};

/** One effect. Structure (sequence/conditional) expands into the queue; asking effects return their decision. */
function runOne(ctx: Ctx, effect: Effect, env: Env): StepResult {
  const s = () => ctx.state;
  switch (effect.op) {
    case 'sequence':
      return { kind: 'expand', effects: effect.effects };
    case 'conditional': {
      const branch = evalCondition(s(), effect.if, env) ? effect.then : effect.else;
      return branch ? { kind: 'expand', effects: [branch] } : { kind: 'done' };
    }
    case 'dealDamage': {
      const n = resolveAmount(s(), effect.amount, env);
      for (const t of anyRefs(s(), effect.to, env)) dealDamage(ctx, env.self, t, n, false);
      break;
    }
    case 'destroy': {
      // CR 702.12b: indestructible permanents aren't destroyed (ADR-036)
      const ids = objectRefs(s(), effect.what, env).filter((id) => !indestructible(s(), id));
      rememberTargets(ctx, ids, env);
      for (const id of ids) if (s().objects[id]) putInGraveyardOrCommandZone(ctx, id, 'destroy');
      break;
    }
    case 'exile': {
      const ids = objectRefs(s(), effect.what, env);
      rememberTargets(ctx, ids, env);
      for (const id of ids) if (s().objects[id]) moveCard(ctx, id, 'exile', 'exile');
      break;
    }
    case 'bounce': {
      const ids = objectRefs(s(), effect.what, env);
      rememberTargets(ctx, ids, env);
      for (const id of ids) if (s().objects[id]) moveCard(ctx, id, 'hand', 'bounce');
      break;
    }
    case 'gainLife': {
      const n = resolveAmount(s(), effect.amount, env);
      for (const seat of playerRefs(s(), effect.player, env)) changeLife(ctx, seat, n, 'gain');
      break;
    }
    case 'addMana': {
      const n = Math.max(0, resolveAmount(s(), effect.amount, env));
      for (const seat of playerRefs(s(), effect.player, env)) changeMana(ctx, seat, effect.pip, n);
      break;
    }
    case 'loseLife': {
      const n = resolveAmount(s(), effect.amount, env);
      for (const seat of playerRefs(s(), effect.player, env)) changeLife(ctx, seat, -n, 'loss');
      break;
    }
    case 'draw': {
      const n = resolveAmount(s(), effect.count, env);
      for (const seat of playerRefs(s(), effect.player, env)) drawCards(ctx, seat, n);
      break;
    }
    case 'createToken': {
      const n = resolveAmount(s(), effect.count, env);
      const entryState = s();
      const made: ObjectId[] = [];
      const follow: Effect[] = [];
      if (effect.attacking === 'eachOpponent') {
        // tapped and attacking (CR 508.4): they were never declared, so "whenever attacks" doesn't see them
        for (const defender of playerRefs(s(), 'opponents', env)) {
          const walkers = s().battlefield.filter((w) => s().objects[w]!.controller === defender && computeCharacteristics(s(), s().objects[w]!).types.includes('Planeswalker'));
          for (let i = 0; i < n; i++) {
            const id = createToken(ctx, env.controller, effect.token, entryState);
            if (id === null) break;
            made.push(id);
            ctx.set((d) => {
              d.objects[id]!.tapped = true;
              d.objects[id]!.attacking = defender;
            });
            // "attacking that player or a planeswalker they control": none chosen = the player
            if (walkers.length) {
              const prompt = `Ficha atacando ${s().players[defender]!.name}: escolha um planeswalker dele, ou nenhum para atacar o jogador`;
              follow.push({ op: 'choose', from: { ids: walkers }, min: 0, max: 1, to: 'stay', prompt }, { op: 'attackChosen', what: { ids: [id] } });
            }
          }
        }
      } else {
        for (const seat of playerRefs(s(), effect.player, env)) {
          for (let i = 0; i < n; i++) {
            const id = createToken(ctx, seat, effect.token, entryState);
            if (id === null) break;
            made.push(id);
          }
        }
      }
      setChosen(ctx, made);
      // the tokens are `chosen` again once their planeswalkers are picked
      if (follow.length) return { kind: 'expand', effects: [...follow, { op: 'choose', from: { ids: made }, min: made.length, max: made.length, to: 'stay', prompt: '' }] };
      break;
    }
    case 'attackChosen': {
      const walker = env.chosen?.[0];
      const w = walker !== undefined ? s().objects[walker] : undefined;
      for (const id of objectRefs(s(), effect.what, env)) {
        const o = s().objects[id];
        if (!o || o.attacking === null || !w || w.zone !== 'battlefield' || w.controller !== o.attacking) continue;
        if (!computeCharacteristics(s(), w).types.includes('Planeswalker')) continue;
        ctx.set((d) => {
          d.objects[id]!.attackingPlaneswalker = walker!;
        });
      }
      break;
    }
    case 'counterSpell':
      for (const id of objectRefs(s(), effect.what, env)) {
        const item = s().stack.find((x) => x.kind === 'spell' && x.objectId === id);
        if (!item) continue;
        ctx.emit({ type: 'spellCountered', stackId: item.stackId, name: item.name, controller: item.controller, to: 'graveyard' }, (d) => {
          d.stack = d.stack.filter((x) => x.stackId !== item.stackId);
        });
        if (isCommanderCard(s(), item.cardId!)) putInGraveyardOrCommandZone(ctx, id, 'counter');
        else moveCard(ctx, id, 'graveyard', 'counter');
      }
      break;
    case 'dig': {
      const top = s().zones[env.controller]!.library.slice(0, effect.count);
      if (top.length === 0) break;
      // "in a random order" (the order is hidden, so drawing it now is the same)
      if (effect.rest === 'bottomRandom') ctx.set((d) => shuffleInPlace(d.rng, top));
      return {
        kind: 'expand',
        effects: [
          { op: 'searchLibrary', filter: effect.filter, count: effect.max, to: effect.to, fromTop: effect.count },
          // what was taken has a new object id by now, so only the rest moves
          effect.rest !== 'graveyard' ? { op: 'move', what: { ids: top }, to: 'library', position: 'bottom' } : { op: 'move', what: { ids: top }, to: 'graveyard' },
        ],
      };
    }
    case 'pump': {
      const scale = effect.scale !== undefined ? resolveAmount(s(), effect.scale, env) : 1;
      for (const id of objectRefs(s(), effect.what, env)) {
        addModifier(ctx, id, {
          source: 'effect',
          power: effect.power * scale,
          toughness: effect.toughness * scale,
          keywords: effect.keywords,
          ...(effect.flags?.length ? { flags: effect.flags } : {}),
          until: 'endOfTurn',
        });
      }
      break;
    }
    case 'addCounters': {
      const n = resolveAmount(s(), effect.count, env);
      for (const id of objectRefs(s(), effect.what, env)) addCounters(ctx, id, effect.counter, n, false, env.controller);
      break;
    }
    case 'tap':
      for (const id of objectRefs(s(), effect.what, env)) tapObject(ctx, id, true);
      break;
    case 'untap':
      for (const id of objectRefs(s(), effect.what, env)) tapObject(ctx, id, false);
      break;
    case 'move': {
      const moved: ObjectId[] = [];
      const ids = objectRefs(s(), effect.what, env);
      rememberTargets(ctx, ids, env);
      for (const id of ids) {
        if (!s().objects[id]) continue;
        const reason = effect.to === 'battlefield' ? 'resolve' : effect.to === 'exile' ? 'exile' : 'manual';
        moved.push(
          moveCard(ctx, id, effect.to, reason, {
            controller: env.controller,
            ...(effect.position ? { position: effect.position } : {}),
            ...(effect.tapped ? { tapped: true } : {}),
            ...(effect.transformed ? { faceIndex: 1 } : {}),
          }),
        );
      }
      setChosen(ctx, moved);
      break;
    }
    case 'shuffle':
      for (const seat of playerRefs(s(), effect.player, env)) shuffleLibrary(ctx, seat);
      break;
    case 'mill': {
      const n = resolveAmount(s(), effect.count, env);
      const milled: ObjectId[] = [];
      for (const seat of playerRefs(s(), effect.player, env)) milled.push(...millCards(ctx, seat, n));
      setChosen(ctx, milled);
      break;
    }
    case 'designate': {
      const seat = playerRefs(s(), effect.player, env)[0];
      if (seat !== undefined && s().designations[effect.designation] !== seat) {
        ctx.emit({ type: 'designationChanged', designation: effect.designation, seat }, (d) => {
          d.designations[effect.designation] = seat;
        });
      }
      break;
    }
    case 'attach': {
      const host = objectRefs(s(), effect.to, env).find((id) => {
        const o = s().objects[id];
        return o?.zone === 'battlefield' && computeCharacteristics(s(), o).isCreature;
      });
      if (host === undefined) break;
      for (const id of objectRefs(s(), effect.what, env)) {
        const o = s().objects[id];
        if (!o || o.zone !== 'battlefield' || o.attachedTo === host || attachmentWouldCycle(id, host, (id) => s().objects[id])) continue;
        ctx.emit({ type: 'attached', objectId: id, to: host }, (d) => {
          d.objects[id]!.attachedTo = host;
        });
      }
      break;
    }
    case 'transform':
      for (const id of objectRefs(s(), effect.what, env)) {
        const o = s().objects[id]!;
        const def = s().defs[s().cards[o.cardId]!.oracleId];
        if (!def || def.faces.length < 2 || o.zone !== 'battlefield') continue;
        const faceIndex = o.faceIndex === 0 ? 1 : 0;
        ctx.emit({ type: 'transformed', objectId: id, faceIndex, name: def.faces[faceIndex]!.name }, (d) => {
          d.objects[id]!.faceIndex = faceIndex;
        });
      }
      break;
    case 'createEmblem': {
      const emblem = { id: s().counters.emblem, controller: env.controller, name: effect.name, text: effect.text, script: effect.script };
      ctx.emit({ type: 'emblemCreated', emblem }, (d) => {
        d.counters.emblem++;
        d.emblems.push(emblem);
      });
      break;
    }
    case 'addPlayerCounters': {
      const n = resolveAmount(s(), effect.count, env);
      for (const seat of playerRefs(s(), effect.player, env)) {
        const before = s().players[seat]!.counters[effect.counter] ?? 0;
        if (n === 0) continue;
        ctx.emit({ type: 'playerCounterChanged', seat, counter: effect.counter, delta: n, total: Math.max(0, before + n) }, (d) => {
          d.players[seat]!.counters[effect.counter] = Math.max(0, before + n);
        });
      }
      break;
    }
    case 'copyToken': {
      const made: ObjectId[] = [];
      const entryState = s();
      for (const id of objectRefs(s(), effect.what, env)) {
        const o = s().objects[id];
        if (o) {
          const id = createToken(ctx, env.controller, copySpecOf(s(), o, effect.overrides ?? {}), entryState);
          if (id !== null) made.push(id);
        }
      }
      setChosen(ctx, made);
      break;
    }
    case 'choose': {
      const candidates = objectRefs(s(), effect.from, env).filter((id) => {
        const o = s().objects[id];
        return !!o && (!effect.filter || matchesSelector(s(), id, { ...effect.filter, zone: effect.filter.zone ?? o.zone }, env.controller, env.self));
      });
      const max = Math.min(effect.max, candidates.length);
      if (max === 0) {
        setChosen(ctx, []);
        break;
      }
      if (effect.to === 'stay' && candidates.length <= effect.min) {
        setChosen(ctx, candidates);
        break;
      }
      return {
        kind: 'ask',
        park: effect,
        decision: { id: 0, seat: env.controller, kind: 'chooseObjects', purpose: 'move', candidates, min: Math.min(effect.min, max), max, label: effect.prompt },
      };
    }
    case 'searchLibrary':
      return askSearch(ctx, effect, env);
    case 'extraCombat':
      ctx.emit({ type: 'combatAdded', seat: env.controller, extraCombats: s().turn.extraCombats + 1 }, (d) => {
        d.turn.extraCombats++;
      });
      break;
    case 'extraLandThisTurn':
      ctx.set((d) => {
        const p = d.players[env.controller]!;
        p.extraLandsThisTurn = (p.extraLandsThisTurn ?? 0) + effect.count;
      });
      break;
    case 'exileTop': {
      const n = resolveAmount(s(), effect.count, env);
      const exiled: ObjectId[] = [];
      for (const seat of playerRefs(s(), effect.player, env)) {
        const before = exiled.length;
        for (const id of s().zones[seat]!.library.slice(0, Math.max(0, n))) exiled.push(moveCard(ctx, id, 'exile', 'exile'));
        if (exiled.length > before) fireTriggers(ctx, { on: 'exiledFromLibrary', owner: seat });
      }
      const until = effect.mayPlay === 'always' ? null : (effect.mayPlay ?? null);
      if (effect.mayPlay) {
        const turn = s().turn.number;
        for (const id of exiled) {
          ctx.emit({ type: 'playPermissionChanged', objectId: id, seat: env.controller, until }, (d) => {
            d.objects[id]!.mayPlay = { seat: env.controller, until, grantedTurn: turn };
          });
        }
      }
      setChosen(ctx, exiled);
      break;
    }
    case 'scry':
    case 'surveil':
    case 'arrange':
      return askArrange(ctx, effect.op, resolveAmount(s(), effect.count, env), env);
    case 'grantPlay': {
      const turn = s().turn.number;
      for (const id of objectRefs(s(), effect.what, env)) {
        const o = s().objects[id];
        if (!o || (o.zone !== 'exile' && o.zone !== 'graveyard')) continue;
        ctx.emit({ type: 'playPermissionChanged', objectId: id, seat: env.controller, until: effect.until }, (d) => {
          d.objects[id]!.mayPlay = { seat: env.controller, until: effect.until, grantedTurn: turn, ...(effect.anyColor ? { anyColor: true as const } : {}) };
        });
      }
      break;
    }
    case 'sacrificeSelf': {
      const source = env.self === null ? undefined : s().objects[env.self];
      if (source?.zone === 'battlefield' && source.controller === env.controller) {
        putInGraveyardOrCommandZone(ctx, source.objectId, 'sacrifice', effect.whenYouDo);
      }
      break;
    }
    case 'discard':
    case 'sacrifice':
      return askChooseEach(ctx, effect, env);
    case 'optional':
      return askOptional(ctx, effect, env);
  }
  return { kind: 'done' };
}

// ---------------------------------------------------------------------------
// Asking effects
// ---------------------------------------------------------------------------

function askSearch(ctx: Ctx, effect: Extract<Effect, { op: 'searchLibrary' }>, env: Env): StepResult {
  // "Its controller may search their library" (ADR-036): that player searches, and gets what they find
  const seat = effect.player ? playerRefs(ctx.state, effect.player, env)[0] : env.controller;
  if (seat === undefined) return { kind: 'done' };
  const library = ctx.state.zones[seat]!.library;
  const cards = effect.fromTop !== undefined ? library.slice(0, effect.fromTop) : [...library];
  if (cards.length === 0) return { kind: 'done' };
  const filter: Selector = { ...effect.filter, zone: 'library' };
  const candidates = cards.filter((id) => matchesSelector(ctx.state, id, filter, seat, env.self));
  return {
    kind: 'ask',
    decision: {
      id: 0,
      seat,
      kind: 'librarySearch',
      player: seat,
      cards,
      candidates,
      max: Math.min(resolveAmount(ctx.state, effect.count, env), candidates.length),
      destinations: [effect.to],
      mustShuffle: effect.fromTop === undefined,
      origin: 'effect',
      ...(effect.tapped ? { tapped: true } : {}),
      ...(effect.fromTop !== undefined ? { fromTop: true } : {}),
    },
  };
}

function askArrange(ctx: Ctx, op: 'scry' | 'surveil' | 'arrange', count: number, env: Env): StepResult {
  const cards = ctx.state.zones[env.controller]!.library.slice(0, Math.max(0, count));
  if (cards.length === 0) return { kind: 'done' };
  const destinations: ArrangeDestination[] = op === 'scry' ? ['top', 'bottom'] : op === 'surveil' ? ['top', 'graveyard'] : ['top'];
  return { kind: 'ask', decision: { id: 0, seat: env.controller, kind: 'arrangeTop', player: env.controller, cards, destinations, origin: 'effect' } };
}

/**
 * A discard or an edict: every referenced player picks for themselves, in
 * turn order from the controller. The effect is re-queued once per player as
 * `{ seat }` so each player is its own decision; when there's nothing to
 * choose (fewer candidates than required) it just happens.
 */
function askChooseEach(ctx: Ctx, effect: Extract<Effect, { op: 'discard' | 'sacrifice' }>, env: Env): StepResult {
  const seats = playerRefs(ctx.state, effect.player, env);
  if (seats.length === 0) return { kind: 'done' };
  if (typeof effect.player !== 'object' || !('seat' in effect.player)) {
    const n = ctx.state.players.length;
    const ordered = [...seats].sort((a, b) => ((a - env.controller + n) % n) - ((b - env.controller + n) % n));
    return { kind: 'expand', effects: ordered.map((seat) => ({ ...effect, player: { seat } }) as Effect) };
  }
  const seat = seats[0]!;
  const count = resolveAmount(ctx.state, effect.count, env);
  if (count <= 0) return { kind: 'done' };

  const candidates =
    effect.op === 'discard'
      ? [...ctx.state.zones[seat]!.hand]
      : zoneObjects(ctx.state, effect.what).filter(
          // the source is `self`: "sacrifice another creature" leaves it out (ADR-037)
          (id) => ctx.state.objects[id]?.controller === seat && matchesSelector(ctx.state, id, effect.what, seat, env.self),
        );
  if (candidates.length === 0) {
    setChosen(ctx, []);
    return { kind: 'done' };
  }
  const upTo = effect.op === 'sacrifice' && !!effect.upTo;

  if (effect.op === 'discard' && effect.random) {
    const picked: ObjectId[] = [];
    const pool = [...candidates];
    for (let i = 0; i < count && pool.length; i++) {
      let j = 0;
      ctx.set((d) => {
        j = nextInt(d.rng, pool.length);
      });
      picked.push(pool.splice(j, 1)[0]!);
    }
    applyChosen(ctx, effect.op, seat, picked);
    return { kind: 'done' };
  }
  if (candidates.length <= count && !upTo) {
    applyChosen(ctx, effect.op, seat, candidates, effect);
    return { kind: 'done' };
  }
  return {
    kind: 'ask',
    // the answer needs the reflexive trigger the decision does not carry
    ...(effect.op === 'sacrifice' && effect.whenYouDo ? { park: effect } : {}),
    decision: {
      id: 0,
      seat,
      kind: 'chooseObjects',
      purpose: effect.op,
      candidates,
      min: upTo ? 0 : count,
      max: Math.min(count, candidates.length),
      label: effect.op === 'discard' ? `descarte ${count} carta(s)` : upTo ? `sacrifique até ${Math.min(count, candidates.length)} permanente(s)` : `sacrifique ${count} permanente(s)`,
    },
  };
}

function applyChosen(ctx: Ctx, purpose: 'discard' | 'sacrifice', seat: Seat, ids: ObjectId[], effect?: Effect): void {
  if (purpose === 'discard') {
    for (const id of ids) moveCard(ctx, id, 'graveyard', 'discard');
    ctx.emit({ type: 'discarded', seat, objectIds: ids });
  } else {
    const sacrifice = () => {
      for (const id of ids) putInGraveyardOrCommandZone(ctx, id, 'sacrifice');
      return ids.length > 0;
    };
    const whenYouDo = effect?.op === 'sacrifice' ? effect.whenYouDo : undefined;
    const holder = whenYouDo ? reflexiveHolder(ctx.state) : null;
    if (whenYouDo && holder) {
      const ability = { kind: 'triggered' as const, trigger: { on: 'sacrificed' as const, which: { isSelf: true } }, effect: whenYouDo.effect, ...(whenYouDo.targets ? { targets: whenYouDo.targets } : {}) };
      withReflexiveTrigger(ctx, { holder, ability }, sacrifice);
    } else sacrifice();
  }
  setChosen(ctx, ids);
}

/** The resolving ability's source, which may already be gone (Grist's last loyalty paid the cost). */
function reflexiveHolder(state: GameState): Holder | null {
  const r = state.resolution;
  if (!r) return null;
  const id = r.env.self;
  const obj = id === null ? undefined : state.objects[id];
  const cardId = obj?.cardId ?? (r.finish.kind === 'ability' ? r.finish.cardId : undefined);
  if (cardId === undefined) return null;
  return { objectId: obj ? id : null, cardId, controller: r.env.controller, name: r.finish.name };
}

function askOptional(ctx: Ctx, effect: Extract<Effect, { op: 'optional' }>, env: Env): StepResult {
  const allowed = !effect.requires || evalCondition(ctx.state, effect.requires, env);
  const cost = effect.cost ? parseManaCost(effect.cost) : null;
  const payable = !cost || planPayment(ctx.state, env.controller, cost) !== null;
  if (!allowed || !payable) return effect.else ? { kind: 'expand', effects: [effect.else] } : { kind: 'done' };
  return {
    kind: 'ask',
    park: effect,
    decision: {
      id: 0,
      seat: env.controller,
      kind: 'optional',
      prompt: effect.prompt,
      ...(cost ? { cost: formatManaCost(cost) } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Answers to asking effects (called from engine.ts's handleChoice)
// ---------------------------------------------------------------------------

export function answerChooseObjects(ctx: Ctx, p: Extract<DecisionRequest, { kind: 'chooseObjects' }>, choice: Extract<Choice, { kind: 'chooseObjects' }>): void {
  const ids = choice.objectIds;
  if (new Set(ids).size !== ids.length) throw new Error('chose the same object twice');
  if (ids.length < p.min || ids.length > p.max) throw new Error(`choose ${p.min === p.max ? p.min : `${p.min} to ${p.max}`}`);
  for (const id of ids) if (!p.candidates.includes(id)) throw new Error('that is not one of the options');
  ctx.set((d) => {
    d.pending = null;
  });
  if (p.purpose === 'discard' || p.purpose === 'sacrifice') {
    const parked = ctx.state.resolution?.pendingEffect;
    if (parked?.op === 'sacrifice') {
      ctx.set((d) => {
        delete d.resolution!.pendingEffect;
      });
    }
    applyChosen(ctx, p.purpose, p.seat, ids, parked?.op === 'sacrifice' ? parked : undefined);
    return;
  }
  // `choose`: move the picked objects where the effect said (ADR-035)
  const effect = ctx.state.resolution?.pendingEffect;
  if (!effect || effect.op !== 'choose') throw new Error('no choice is waiting');
  if (effect.to === 'stay') {
    ctx.set((d) => {
      if (d.resolution) {
        delete d.resolution.pendingEffect;
        d.resolution.env.chosen = ids;
      }
    });
    return;
  }
  const to = effect.to;
  const moved = ids.map((id) => moveCard(ctx, id, to, to === 'battlefield' ? 'resolve' : 'manual', { controller: p.seat }));
  ctx.set((d) => {
    if (d.resolution) {
      delete d.resolution.pendingEffect;
      d.resolution.env.chosen = moved;
    }
  });
}

/** The printed card as a token spec — a copy's copiable values, read once (ADR-029/035). */
export function copySpecOf(state: GameState, o: GameObject, overrides: Partial<TokenSpec>): TokenSpec {
  const face = faceOf(state, o);
  const oracleId = state.cards[o.cardId]!.oracleId;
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
    copyOf: copiedOracleId(oracleId) ?? oracleId,
    ...overrides,
  };
}

/** "You may": accepting pays the mana (planned, no confirmation) and queues `then`; declining queues `else`. */
export function answerOptional(ctx: Ctx, p: Extract<DecisionRequest, { kind: 'optional' }>, accept: boolean): void {
  const r = ctx.state.resolution;
  if (!r) throw new Error('nothing is resolving');
  const effect = findOptional(r);
  ctx.set((d) => {
    d.pending = null;
  });
  if (accept && p.cost) {
    const cost = parseManaCost(p.cost);
    const plan = planPayment(ctx.state, p.seat, cost);
    if (!plan) throw new Error('cannot pay that anymore');
    payMana(ctx, p.seat, cost, plan);
  }
  const branch = accept ? effect.then : effect.else;
  ctx.set((d) => {
    delete d.resolution!.pendingEffect;
    if (branch) d.resolution!.queue.unshift(branch);
  });
}

/** The `optional` effect being asked about waits in `resolution.pendingEffect`. */
function findOptional(r: Resolution): Extract<Effect, { op: 'optional' }> {
  const e = r.pendingEffect;
  if (!e || e.op !== 'optional') throw new Error('no optional effect is waiting');
  return e;
}

/**
 * Pays a planned set of mana sources: taps them, then fires what using them
 * costs besides the tap — painland damage (ADR-028), a Treasure's sacrifice
 * (ADR-030). The single place every cast, activation and "you may pay" pays mana.
 */
export function payMana(ctx: Ctx, seat: Seat, cost: ManaCost, tapped: ObjectId[], exclude?: ObjectId): void {
  const side = manaSideEffects(ctx.state, seat, cost, tapped, exclude);
  const sacrificed = manaSources(ctx.state, seat, exclude)
    .filter((src) => src.sacrifice && tapped.includes(src.objectId))
    .map((src) => src.objectId);
  const spend = floatingSpend(ctx.state, seat, cost, tapped, exclude);
  for (const id of tapped) tapObject(ctx, id, true);
  if (tapped.length) ctx.emit({ type: 'manaPaid', seat, tapped, cost: formatManaCost(cost) });
  spendFloating(ctx, seat, spend);
  runManaSideEffects(ctx, seat, side);
  for (const id of sacrificed) putInGraveyardOrCommandZone(ctx, id, 'sacrifice');
}

/** Life and discards of a cost, paid with the mana (CR 601.2h/602.2h). Sacrifices wait until the item is on the stack. */
export function payExtraCost(ctx: Ctx, seat: Seat, cost: { life?: number; discard?: number }, picks: CostPicks): void {
  if (cost.life) changeLife(ctx, seat, -cost.life, 'loss');
  const discards = picks.discard ?? [];
  if (discards.length) {
    for (const id of discards) moveCard(ctx, id, 'graveyard', 'discard');
    ctx.emit({ type: 'discarded', seat, objectIds: discards });
  }
}

/** Painland damage and the like, right after the mana is paid (ADR-028). Mana abilities never use the stack. */
export function runManaSideEffects(ctx: Ctx, seat: Seat, sources: ObjectId[]): void {
  for (const id of sources) {
    const effect = manaSideEffectOf(ctx.state, id);
    if (effect) runEffect(ctx, effect, envFor(seat, id));
  }
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export function legalTargets(state: GameState, spec: TargetSpec, you: Seat, self: ObjectId | null): Target[] {
  const seats = aliveSeats(state);
  switch (spec.kind) {
    case 'player':
      return seats.filter((s) => spec.who === 'any' || s !== you).map((seat) => ({ kind: 'player', seat }));
    case 'object':
      return zoneObjects(state, spec.selector)
        .filter((id) => matchesSelector(state, id, spec.selector, you, self) && targetable(state, id, you))
        .map((objectId) => ({ kind: 'object', objectId }));
    case 'any': {
      // "any target": a creature, a player or a planeswalker (CR 115.4, ADR-033)
      const creatures: Target[] = state.battlefield
        .filter((id) => {
          const o = state.objects[id];
          if (!o) return false;
          const ch = computeCharacteristics(state, o);
          return (ch.isCreature || ch.types.includes('Planeswalker')) && targetable(state, id, you);
        })
        .map((objectId) => ({ kind: 'object', objectId }));
      return [...creatures, ...seats.map((seat): Target => ({ kind: 'player', seat }))];
    }
    case 'playerOrPlaneswalker':
      // Boros Charm (ADR-042): the two halves of "any target" without creatures
      return [
        ...legalTargets(state, { kind: 'object', selector: { types: ['Planeswalker'] } }, you, self),
        ...legalTargets(state, { kind: 'player', who: 'any' }, you, self),
      ];
  }
}

/** CR 702.18/702.11: shroud can't be targeted at all, hexproof not by opponents (ADR-036). */
function targetable(state: GameState, id: ObjectId, you: Seat): boolean {
  const o = state.objects[id];
  if (!o || o.zone !== 'battlefield') return true;
  const kw = computeCharacteristics(state, o).keywords;
  if (kw.includes('shroud')) return false;
  return !(kw.includes('hexproof') && o.controller !== you);
}

export function targetStillLegal(state: GameState, spec: TargetSpec, t: Target, you: Seat, self: ObjectId | null): boolean {
  return legalTargets(state, spec, you, self).some((l) => sameTarget(l, t));
}

export function sameTarget(a: Target, b: Target): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === 'object' ? a.objectId === (b as { objectId: ObjectId }).objectId : a.seat === (b as { seat: Seat }).seat;
}

/** Cheap polarity read for bots: does this effect hurt what it points at? */
export function effectPolarity(e: Effect | null): 'hostile' | 'friendly' | 'neutral' {
  if (!e) return 'neutral';
  switch (e.op) {
    case 'dealDamage':
    case 'destroy':
    case 'exile':
    case 'bounce':
    case 'loseLife':
    case 'tap':
    case 'discard':
    case 'sacrifice':
    case 'mill':
      return 'hostile';
    case 'pump':
      // a -X/-X pump or a "can't block" is aimed at an enemy (ADR-030)
      return e.power < 0 || e.toughness < 0 || e.flags?.includes('cantBlock') ? 'hostile' : 'friendly';
    case 'addCounters':
      return e.counter === '-1/-1' ? 'hostile' : 'friendly';
    case 'gainLife':
    case 'addMana':
    case 'draw':
    case 'untap':
    case 'createToken':
    case 'designate':
    case 'attach':
    case 'transform':
    case 'createEmblem':
    case 'addPlayerCounters':
    case 'copyToken':
    case 'extraCombat':
    case 'extraLandThisTurn':
      return 'friendly';
    case 'exileTop':
      return 'neutral';
    case 'choose':
      return 'neutral';
    case 'move':
      return e.to === 'battlefield' || e.to === 'hand' ? 'friendly' : 'hostile';
    case 'searchLibrary':
    case 'shuffle':
    case 'scry':
    case 'surveil':
    case 'arrange':
    case 'grantPlay':
    case 'dig':
      return 'neutral';
    case 'counterSpell':
      return 'hostile';
    case 'attackChosen':
      return 'neutral';
    case 'sacrificeSelf':
      return effectPolarity(e.whenYouDo);
    case 'optional':
      return effectPolarity(e.then);
    case 'sequence': {
      const ps = e.effects.map(effectPolarity);
      return ps.includes('hostile') ? 'hostile' : ps.includes('friendly') ? 'friendly' : 'neutral';
    }
    case 'conditional':
      return effectPolarity(e.then);
  }
}
