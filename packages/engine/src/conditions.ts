/**
 * Amounts, conditions and references, evaluated against a state and an
 * environment. Split out of `interpreter.ts` so that zone changes (`ctx.ts`:
 * "enters tapped unless…", ADR-028), mana sources (`options.ts`: "activate only
 * if you control…") and trigger matching can read them without importing the
 * interpreter, which imports `ctx.ts`.
 */
import type { EffectEnv, GameState, Target } from './state';
import type { AnyRef, Amount, Condition, ObjectRef, PlayerRef, Selector } from './effects';
import type { ObjectId, Seat } from './ids';
import { computeCharacteristics, faceOf, matchesCharacteristics, matchesSelector } from './characteristics';

export type Env = EffectEnv;

export function envFor(controller: Seat, self: ObjectId | null): Env {
  return { controller, self, targets: [], x: 0 };
}

const alive = (state: GameState): Seat[] => state.players.filter((p) => !p.lost).map((p) => p.seat);

export function resolveAmount(state: GameState, a: Amount, env: Env): number {
  if (typeof a === 'number') return a;
  if (a === 'x') return env.x;
  if (a === 'opponents') return alive(state).filter((s) => s !== env.controller).length;
  if (a === 'chosenCount') return env.chosen?.length ?? 0;
  if (a === 'resolvedThisTurn') {
    const o = env.self != null ? state.objects[env.self] : undefined;
    if (!o?.resolved || o.resolved.turn !== state.turn.number || env.abilityIndex === undefined) return 0;
    return o.resolved.counts[env.abilityIndex] ?? 0;
  }
  if (a === 'cardTypesInGraveyard') {
    const types = new Set<string>();
    for (const id of state.zones[env.controller]?.graveyard ?? []) {
      const o = state.objects[id];
      if (o) for (const t of computeCharacteristics(state, o).types) types.add(t);
    }
    return types.size;
  }
  if (a === 'eventAmount') return env.amount ?? 0;
  if (a === 'lifeGainedThisTurn') return state.players[env.controller]?.lifeGainedThisTurn ?? 0;
  if (a === 'lifeLostThisTurn') return state.players[env.controller]?.lifeLostThisTurn ?? 0;
  if (a === 'life') return state.players[env.controller]?.life ?? 0;
  if (a === 'startingLife') return state.players[env.controller]?.startingLife ?? 0;
  if ('count' in a) return countMatching(state, a.count, env);
  if ('enteredThisTurn' in a) {
    const sel = a.enteredThisTurn;
    return (state.enteredThisTurn ?? []).filter((e) => {
      if (sel.controller === 'you' && e.controller !== env.controller) return false;
      if (sel.controller === 'opponent' && e.controller === env.controller) return false;
      if (sel.excludeSelf && e.objectId === env.self) return false;
      return matchesCharacteristics(e.characteristics, sel, false, e.token);
    }).length;
  }
  if ('mostAmongOpponents' in a) {
    const sel = { ...a.mostAmongOpponents, controller: 'you' as const };
    return Math.max(0, ...alive(state).filter((seat) => seat !== env.controller).map((seat) => countMatching(state, sel, { ...env, controller: seat })));
  }
  if ('manaValueOf' in a) {
    const id = objectRefs(state, a.manaValueOf, env)[0];
    const o = id !== undefined ? state.objects[id] : undefined;
    if (o) return computeCharacteristics(state, o).manaValue;
    return lastKnownOf(a.manaValueOf, env)?.manaValue ?? 0;
  }
  if ('devotion' in a) {
    let n = 0;
    for (const id of state.battlefield) {
      const o = state.objects[id];
      if (!o || o.controller !== env.controller) continue;
      const cost = faceOf(state, o).manaCost ?? '';
      for (const m of cost.matchAll(/\{([^}]+)\}/g)) if (a.devotion.some((c) => m[1]!.split('/').includes(c))) n++;
    }
    return n;
  }
  if ('playerCounter' in a) return state.players[env.controller]?.counters[a.playerCounter] ?? 0;
  if ('product' in a) return resolveAmount(state, a.product[0], env) * resolveAmount(state, a.product[1], env);
  if ('sum' in a) return resolveAmount(state, a.sum[0], env) + resolveAmount(state, a.sum[1], env);
  if ('toughnessOf' in a) {
    const id = objectRefs(state, a.toughnessOf, env)[0];
    const o = id !== undefined ? state.objects[id] : undefined;
    return o ? Math.max(0, computeCharacteristics(state, o).toughness ?? 0) : 0;
  }
  if ('powerOf' in a) {
    const id = objectRefs(state, a.powerOf, env)[0];
    const o = id !== undefined ? state.objects[id] : undefined;
    if (o) return Math.max(0, computeCharacteristics(state, o).power ?? 0);
    // a source that left while its trigger was pending: its last known power (CR 608.2h)
    if (a.powerOf === 'self' && env.self != null && state.departedSourcePower?.[env.self] !== undefined) return Math.max(0, state.departedSourcePower[env.self]!);
    return lastKnownOf(a.powerOf, env)?.power ?? 0;
  }
  const id = objectRefs(state, a.countersOn, env)[0];
  return id !== undefined ? (state.objects[id]?.counters[a.counter] ?? 0) : 0;
}

/** A target this resolution already moved, as it last existed (ADR-036). */
function lastKnownOf(ref: ObjectRef | number, env: Env): NonNullable<Env['lastKnown']>[number] | undefined {
  const index = typeof ref === 'number' ? ref : typeof ref === 'object' && 'target' in ref ? ref.target : undefined;
  if (index === undefined) return undefined;
  const t = env.targets[index];
  return t && t.kind === 'object' ? env.lastKnown?.[t.objectId] : undefined;
}

function countMatching(state: GameState, sel: Selector, env: Env): number {
  return zoneObjects(state, sel).filter((id) => matchesSelector(state, id, sel, env.controller, env.self)).length;
}

export function zoneObjects(state: GameState, sel: Selector): ObjectId[] {
  const zone = sel.zone ?? 'battlefield';
  if (zone === 'battlefield') return [...state.battlefield];
  if (zone === 'stack') return state.stack.flatMap((s) => (s.objectId !== null ? [s.objectId] : []));
  return state.zones.flatMap((z) => z[zone]);
}

export function playerRefs(state: GameState, ref: PlayerRef, env: Env): Seat[] {
  const seats = alive(state);
  if (ref === 'controller') return seats.includes(env.controller) ? [env.controller] : [];
  if (ref === 'opponents') return seats.filter((s) => s !== env.controller);
  if (ref === 'each') return seats;
  if (ref === 'subjectPlayer') return env.subjectPlayer != null && seats.includes(env.subjectPlayer) ? [env.subjectPlayer] : [];
  if (ref === 'otherOpponents') return seats.filter((s) => s !== env.controller && s !== env.subjectPlayer);
  if ('seat' in ref) return seats.includes(ref.seat) ? [ref.seat] : [];
  if ('controllerOf' in ref) {
    const t = env.targets[ref.controllerOf];
    const o = t && t.kind === 'object' ? state.objects[t.objectId] : undefined;
    const controller = o?.controller ?? lastKnownOf(ref.controllerOf, env)?.controller;
    return controller !== undefined && seats.includes(controller) ? [controller] : [];
  }
  const t = env.targets[ref.target];
  return t && t.kind === 'player' && seats.includes(t.seat) ? [t.seat] : [];
}

export function objectRefs(state: GameState, ref: ObjectRef, env: Env): ObjectId[] {
  const exists = (id: ObjectId | null | undefined): id is ObjectId => id != null && !!state.objects[id];
  if (ref === 'self') return exists(env.self) ? [env.self] : [];
  if (ref === 'subject') return exists(env.subject) ? [env.subject] : [];
  if (ref === 'chosen') return (env.chosen ?? []).filter(exists);
  if ('ids' in ref) return ref.ids.filter(exists);
  if ('target' in ref) {
    const t = env.targets[ref.target];
    return t && t.kind === 'object' && exists(t.objectId) ? [t.objectId] : [];
  }
  if ('inZone' in ref) {
    const ids = playerRefs(state, ref.of, env).flatMap((seat) => state.zones[seat]![ref.inZone]);
    const filter = ref.filter;
    return filter ? ids.filter((id) => matchesSelector(state, id, { ...filter, zone: ref.inZone }, env.controller, env.self)) : ids;
  }
  return zoneObjects(state, ref.each).filter((id) => matchesSelector(state, id, ref.each, env.controller, env.self));
}

export function anyRefs(state: GameState, ref: AnyRef, env: Env): Target[] {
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

export function evalCondition(state: GameState, c: Condition, env: Env): boolean {
  switch (c.kind) {
    case 'compare': {
      const l = resolveAmount(state, c.left, env);
      const r = resolveAmount(state, c.right, env);
      switch (c.op) {
        case '>=':
          return l >= r;
        case '<=':
          return l <= r;
        case '==':
          return l === r;
        case '>':
          return l > r;
        case '<':
          return l < r;
      }
    }
    // falls through never: every op returns
    case 'targetIs': {
      const t = env.targets[c.target];
      if (!t || t.kind !== 'object') return false;
      return matchesSelector(state, t.objectId, c.selector, env.controller, env.self);
    }
    case 'subjectHasSubtype': {
      const id = env.subject;
      if (id == null) return false;
      const obj = state.objects[id];
      const subtypes = obj?.zone === 'battlefield'
        ? computeCharacteristics(state, obj).subtypes
        : state.departedSubjectSubtypes?.[id];
      return subtypes?.includes(c.subtype) ?? false;
    }
    case 'subjectIs': {
      const id = env.subject;
      const o = id != null ? state.objects[id] : undefined;
      return !!o && matchesSelector(state, o.objectId, { ...c.selector, zone: c.selector.zone ?? o.zone }, env.controller, env.self);
    }
    case 'enteredFrom': {
      const id = c.what === 'self' ? env.self : env.subject;
      return id != null && state.objects[id]?.enteredFrom === c.zone;
    }
    case 'isMonarch':
      return state.designations.monarch != null && state.designations.monarch === (c.who === 'subjectPlayer' ? env.subjectPlayer : env.controller);
    case 'noMonarch':
      return state.designations.monarch == null;
    case 'yourMainPhase':
      return state.turn.active === env.controller && (state.turn.step === 'main1' || state.turn.step === 'main2');
    case 'not':
      return !evalCondition(state, c.condition, env);
    case 'yourTurn':
      return state.turn.active === env.controller;
    case 'firstCombat':
      return (state.turn.combatsThisTurn ?? 0) <= 1;
    case 'opponentLifeAtMost':
      return state.players.some((p) => !p.lost && p.seat !== env.controller && p.life <= c.life);
    case 'chosenIs':
      return (env.chosen ?? []).some((id) => {
        const o = state.objects[id];
        return !!o && matchesSelector(state, id, { ...c.selector, zone: c.selector.zone ?? o.zone }, env.controller, env.self);
      });
  }
}
