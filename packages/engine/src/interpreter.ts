import type { GameState, Target } from './state';
import type { AnyRef, Effect, ObjectRef, PlayerRef, TargetSpec } from './effects';
import type { ObjectId, Seat } from './ids';
import { computeCharacteristics, matchesSelector } from './characteristics';
import { evalCondition, resolveAmount, zoneObjects, type Env } from './conditions';
import {
  addCounters,
  addModifier,
  aliveSeats,
  changeLife,
  createToken,
  dealDamage,
  drawCards,
  moveCard,
  putInGraveyardOrCommandZone,
  tapObject,
  type Ctx,
} from './ctx';

export type { Env };

function objectRefs(state: GameState, ref: ObjectRef, env: Env): ObjectId[] {
  if (ref === 'self') return env.self !== null && state.objects[env.self] ? [env.self] : [];
  if ('target' in ref) {
    const t = env.targets[ref.target];
    return t && t.kind === 'object' && state.objects[t.objectId] ? [t.objectId] : [];
  }
  return zoneObjects(state, ref.each).filter((id) => matchesSelector(state, id, ref.each, env.controller, env.self));
}

function playerRefs(state: GameState, ref: PlayerRef, env: Env): Seat[] {
  const alive = aliveSeats(state);
  if (ref === 'controller') return alive.includes(env.controller) ? [env.controller] : [];
  if (ref === 'opponents') return alive.filter((s) => s !== env.controller);
  if (ref === 'each') return alive;
  const t = env.targets[ref.target];
  return t && t.kind === 'player' ? [t.seat] : [];
}

function anyRefs(state: GameState, ref: AnyRef, env: Env): Target[] {
  if (ref === 'self') return objectRefs(state, ref, env).map((objectId) => ({ kind: 'object', objectId }));
  if (typeof ref === 'string') return playerRefs(state, ref, env).map((seat) => ({ kind: 'player', seat }));
  if ('target' in ref) {
    const t = env.targets[ref.target];
    if (!t) return [];
    if (t.kind === 'object' && !state.objects[t.objectId]) return [];
    return [t];
  }
  return objectRefs(state, ref, env).map((objectId) => ({ kind: 'object', objectId }));
}

export function runEffect(ctx: Ctx, effect: Effect, env: Env): void {
  const s = () => ctx.state;
  switch (effect.op) {
    case 'sequence':
      for (const e of effect.effects) runEffect(ctx, e, env);
      return;
    case 'conditional':
      if (evalCondition(s(), effect.if, env)) runEffect(ctx, effect.then, env);
      else if (effect.else) runEffect(ctx, effect.else, env);
      return;
    case 'dealDamage': {
      const n = resolveAmount(s(), effect.amount, env);
      for (const t of anyRefs(s(), effect.to, env)) dealDamage(ctx, env.self, t, n, false);
      return;
    }
    case 'destroy':
      for (const id of objectRefs(s(), effect.what, env)) putInGraveyardOrCommandZone(ctx, id, 'destroy');
      return;
    case 'exile':
      for (const id of objectRefs(s(), effect.what, env)) moveCard(ctx, id, 'exile', 'exile');
      return;
    case 'bounce':
      for (const id of objectRefs(s(), effect.what, env)) moveCard(ctx, id, 'hand', 'bounce');
      return;
    case 'gainLife': {
      const n = resolveAmount(s(), effect.amount, env);
      for (const seat of playerRefs(s(), effect.player, env)) changeLife(ctx, seat, n, 'gain');
      return;
    }
    case 'loseLife': {
      const n = resolveAmount(s(), effect.amount, env);
      for (const seat of playerRefs(s(), effect.player, env)) changeLife(ctx, seat, -n, 'loss');
      return;
    }
    case 'draw': {
      const n = resolveAmount(s(), effect.count, env);
      for (const seat of playerRefs(s(), effect.player, env)) drawCards(ctx, seat, n);
      return;
    }
    case 'createToken': {
      const n = resolveAmount(s(), effect.count, env);
      for (const seat of playerRefs(s(), effect.player, env)) for (let i = 0; i < n; i++) createToken(ctx, seat, effect.token);
      return;
    }
    case 'pump':
      for (const id of objectRefs(s(), effect.what, env)) {
        addModifier(ctx, id, {
          source: 'effect',
          power: effect.power,
          toughness: effect.toughness,
          keywords: effect.keywords,
          until: 'endOfTurn',
        });
      }
      return;
    case 'addCounters': {
      const n = resolveAmount(s(), effect.count, env);
      for (const id of objectRefs(s(), effect.what, env)) addCounters(ctx, id, effect.counter, n);
      return;
    }
    case 'tap':
      for (const id of objectRefs(s(), effect.what, env)) tapObject(ctx, id, true);
      return;
    case 'untap':
      for (const id of objectRefs(s(), effect.what, env)) tapObject(ctx, id, false);
      return;
  }
}

export function legalTargets(state: GameState, spec: TargetSpec, you: Seat, self: ObjectId | null): Target[] {
  const alive = aliveSeats(state);
  switch (spec.kind) {
    case 'player':
      return alive.filter((s) => spec.who === 'any' || s !== you).map((seat) => ({ kind: 'player', seat }));
    case 'object':
      return zoneObjects(state, spec.selector)
        .filter((id) => matchesSelector(state, id, spec.selector, you, self))
        .map((objectId) => ({ kind: 'object', objectId }));
    case 'any': {
      const creatures: Target[] = state.battlefield
        .filter((id) => {
          const o = state.objects[id];
          return o && computeCharacteristics(state, o).isCreature;
        })
        .map((objectId) => ({ kind: 'object', objectId }));
      return [...creatures, ...alive.map((seat): Target => ({ kind: 'player', seat }))];
    }
  }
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
      return 'hostile';
    case 'pump':
    case 'addCounters':
    case 'gainLife':
    case 'draw':
    case 'untap':
    case 'createToken':
      return 'friendly';
    case 'sequence': {
      const ps = e.effects.map(effectPolarity);
      return ps.includes('hostile') ? 'hostile' : ps.includes('friendly') ? 'friendly' : 'neutral';
    }
    case 'conditional':
      return effectPolarity(e.then);
  }
}
