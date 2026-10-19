/**
 * The P/T this seat just typed, shown until the animated view catches up.
 * Local to this browser: the host still owns the number, and a refusal drops
 * the preview only when a newer edit has not already replaced it.
 */
import { useSyncExternalStore } from 'react';
import type { ObjectId } from '@mtg-runner/engine';

export interface PtPair {
  power: number;
  toughness: number;
}

interface Entry {
  pt: PtPair;
  gen: number;
}

let entries = new Map<ObjectId, Entry>();
let nextGen = 1;
const pending = new Map<string, number>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function ptPreviewOf(objectId: ObjectId): PtPair | null {
  return entries.get(objectId)?.pt ?? null;
}

export function usePtPreview(objectId: ObjectId): PtPair | null {
  return useSyncExternalStore(subscribe, () => ptPreviewOf(objectId));
}

/** Paint `next` at once. The returned id goes out with the action. */
export function beginPtEdit(objectId: ObjectId, next: PtPair): string {
  const gen = nextGen++;
  const requestId = `pt-${gen}`;
  entries = new Map(entries).set(objectId, { pt: next, gen });
  pending.set(requestId, gen);
  emit();
  return requestId;
}

/** A refused edit reverts, unless a later keystroke already replaced it. */
export function confirmPtEdit(requestId: string, ok: boolean): void {
  const gen = pending.get(requestId);
  if (gen === undefined) return;
  pending.delete(requestId);
  if (ok) return;
  const next = new Map(entries);
  let changed = false;
  for (const [id, entry] of entries) {
    if (entry.gen !== gen) continue;
    next.delete(id);
    changed = true;
  }
  if (!changed) return;
  entries = next;
  emit();
}

/** Drop a preview once the animated battlefield shows the same pair. */
export function settlePtPreview(view: { battlefield: { objectId: ObjectId; power: number | null; toughness: number | null }[] } | null): void {
  if (!view || entries.size === 0) return;
  const next = new Map(entries);
  let changed = false;
  for (const [id, entry] of entries) {
    const card = view.battlefield.find((c) => c.objectId === id);
    if (!card || card.power !== entry.pt.power || card.toughness !== entry.pt.toughness) continue;
    next.delete(id);
    changed = true;
  }
  if (!changed) return;
  entries = next;
  emit();
}

export function clearPtPreviews(): void {
  pending.clear();
  if (entries.size === 0) return;
  entries = new Map();
  emit();
}
