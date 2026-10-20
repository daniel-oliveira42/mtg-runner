/**
 * Cards another seat just touched, outlined in that seat's hue (§4.9): put
 * onto the battlefield or the stack, tapped or untapped by hand, or given a
 * counter or a P/T change. Mana does not count. The outline stays until this
 * seat hovers the card or its own next turn begins. Local to this browser.
 */
import { useSyncExternalStore } from 'react';
import type { GameEvent, ObjectId, Seat } from '@mtg-runner/engine';
import type { RewindAnchor, ViewStep } from './protocol';

/**
 * Who submitted the action that produced step `seq`. The host keeps one anchor
 * per step, and only an action's first step names its seat: the actor is the
 * seat of the latest anchor at or before `seq` that has one.
 */
export function actorAt(anchors: readonly RewindAnchor[], seq: number): Seat | null {
  let actor: Seat | null = null;
  let at = -Infinity;
  for (const a of anchors) {
    if (a.seat !== undefined && a.seq <= seq && a.seq > at) {
      at = a.seq;
      actor = a.seat;
    }
  }
  return actor;
}

const producesMana = (e: GameEvent | undefined) => e?.type === 'manaChanged';

function touched(e: GameEvent, next: GameEvent | undefined): ObjectId | null {
  switch (e.type) {
    case 'cardMoved':
      return e.to === 'battlefield' || e.to === 'stack' ? e.newObjectId : null;
    case 'tapped':
      // "Tirar mana" taps by hand too, then adds the mana right after
      return e.manual && !(e.tapped && producesMana(next)) ? e.objectId : null;
    case 'countersChanged':
    case 'modifierAdded':
    case 'modifierRemoved':
      return e.objectId;
    default:
      return null;
  }
}

export interface TouchUpdate {
  /** objects to outline, with the hue of the seat that touched them */
  touched: Map<ObjectId, Seat>;
  /** this seat's own turn began somewhere in the burst: earlier outlines go */
  clear: boolean;
}

/** What a burst changes in the outlines, seen from `you` (`null`: spectating, nobody is you). */
export function touchesFrom(steps: readonly ViewStep[], anchors: readonly RewindAnchor[], you: Seat | null): TouchUpdate {
  const out: TouchUpdate = { touched: new Map(), clear: false };
  steps.forEach((s, i) => {
    const e = s.event;
    if (e.type === 'turnBegan' && e.active === you) {
      out.clear = true;
      out.touched.clear();
      return;
    }
    const id = touched(e, steps[i + 1]?.event);
    if (id === null) return;
    const actor = actorAt(anchors, s.seq);
    if (actor === null || actor === you) out.touched.delete(id);
    else out.touched.set(id, actor);
  });
  return out;
}

let entries = new Map<ObjectId, Seat>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function touchedBy(objectId: ObjectId): Seat | null {
  return entries.get(objectId) ?? null;
}

export function useTouchedBy(objectId: ObjectId): Seat | null {
  return useSyncExternalStore(subscribe, () => touchedBy(objectId));
}

export function applyTouches(update: TouchUpdate): void {
  if (!update.clear && update.touched.size === 0) return;
  const next = update.clear ? new Map<ObjectId, Seat>() : new Map(entries);
  for (const [id, seat] of update.touched) next.set(id, seat);
  entries = next;
  emit();
}

/** This seat looked at it: the outline has done its job. */
export function seeTouch(objectId: ObjectId): void {
  if (!entries.has(objectId)) return;
  entries = new Map(entries);
  entries.delete(objectId);
  emit();
}

export function clearTouches(): void {
  if (entries.size === 0) return;
  entries = new Map();
  emit();
}
