/**
 * The cards this viewer split out of their pile ("Separar", CardMenu.tsx):
 * each is drawn on its own until "Juntar" puts it back. A view preference of
 * this browser only — nothing goes to the engine or to the other seats — and
 * it lives as long as the page. An object that leaves the battlefield is a new
 * object (CR 400.7), so its id stops mattering; the table prunes them
 * (`pruneApart`) so a later game reusing an id starts piled.
 */
import { useSyncExternalStore } from 'react';
import type { ObjectId } from '@mtg-runner/engine';

let apart: ReadonlySet<ObjectId> = new Set();
const listeners = new Set<() => void>();

function set(next: ReadonlySet<ObjectId>) {
  apart = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePileApart(): ReadonlySet<ObjectId> {
  return useSyncExternalStore(subscribe, () => apart);
}

export function splitPile(ids: readonly ObjectId[]) {
  set(new Set([...apart, ...ids]));
}

export function joinPile(ids: readonly ObjectId[]) {
  const drop = new Set(ids);
  set(new Set([...apart].filter((id) => !drop.has(id))));
}

/** Forget every id not on the battlefield any more. */
export function pruneApart(onField: ReadonlySet<ObjectId>) {
  if ([...apart].every((id) => onField.has(id))) return;
  set(new Set([...apart].filter((id) => onField.has(id))));
}
