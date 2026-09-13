/**
 * Amounts and conditions, evaluated against a state and a seat. Split out of
 * `interpreter.ts` so that zone changes (`ctx.ts`: "enters tapped unless…",
 * ADR-028) and mana sources (`options.ts`: "activate only if you control…")
 * can read them without importing the interpreter, which imports `ctx.ts`.
 */
import type { GameState, Target } from './state';
import type { Amount, Condition, Selector } from './effects';
import type { ObjectId, Seat } from './ids';
import { matchesSelector } from './characteristics';

export interface Env {
  controller: Seat;
  /** the source object (spell on the stack or the permanent whose ability this is); may be gone */
  self: ObjectId | null;
  targets: Target[];
  /** X as paid for this spell/ability (CR 107.3); 0 when there was no {X} (ADR-025) */
  x: number;
}

export function envFor(controller: Seat, self: ObjectId | null): Env {
  return { controller, self, targets: [], x: 0 };
}

export function resolveAmount(state: GameState, a: Amount, env: Env): number {
  if (typeof a === 'number') return a;
  if (a === 'x') return env.x;
  if (a === 'opponents') return state.players.filter((p) => !p.lost && p.seat !== env.controller).length;
  return countMatching(state, a.count, env);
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

export function evalCondition(state: GameState, c: Condition, env: Env): boolean {
  if (c.kind === 'compare') {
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
  const t = env.targets[c.target];
  if (!t || t.kind !== 'object') return false;
  return matchesSelector(state, t.objectId, c.selector, env.controller, env.self);
}
