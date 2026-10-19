import { useSyncExternalStore } from 'react';
import type { Seat } from '@mtg-runner/engine';

/** Local-only life previews. Button presses notify the score, not the board. */
export class LifePreviewStore {
  private values = new Map<Seat, number>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(seat: Seat): number | null { return this.values.get(seat) ?? null; }

  set(seat: Seat, value: number | null): void {
    if (this.get(seat) === value) return;
    if (value === null) this.values.delete(seat);
    else this.values.set(seat, value);
    for (const listener of this.listeners) listener();
  }

  clear(): void {
    if (!this.values.size) return;
    this.values.clear();
    for (const listener of this.listeners) listener();
  }
}

export function useLifePreview(store: LifePreviewStore, seat: Seat): number | null {
  return useSyncExternalStore(store.subscribe, () => store.get(seat), () => store.get(seat));
}
