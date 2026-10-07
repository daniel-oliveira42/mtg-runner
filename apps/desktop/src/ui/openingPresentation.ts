import type { ObjectView } from '@mtg-runner/engine';

export type OpeningPhase = 'preparing' | 'entering' | 'ready' | 'exiting';
export interface OpeningSnapshot {
  hand: readonly ObjectView[];
  phase: OpeningPhase;
  generation: number;
}

export const handKey = (hand: readonly ObjectView[]): string => hand.map((c) => c.objectId).join(',');

/** Presentation only: never adopts a future view before the animation queue drains. */
export class OpeningPresentation {
  private snapshot: OpeningSnapshot = { hand: [], phase: 'preparing', generation: 0 };
  private listeners = new Set<() => void>();
  private targetKey = '';
  private target: readonly ObjectView[] = [];
  private prepared = false;
  private preparation: AbortController | null = null;

  constructor(private prepare: (hand: readonly ObjectView[], signal: AbortSignal) => Promise<void>) {}

  getSnapshot = (): OpeningSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  update(hand: readonly ObjectView[], settled: boolean): void {
    const key = handKey(hand);
    if (key !== this.targetKey) {
      this.preparation?.abort();
      this.preparation = null;
      this.prepared = false;
      this.targetKey = key;
      this.target = hand;
      // Keep the outgoing geometry frozen even as intermediate views lose cards.
      this.set({ phase: this.snapshot.hand.length ? 'exiting' : 'preparing', generation: this.snapshot.generation + 1 });
    }
    if (!settled || !hand.length || this.preparation || this.prepared) return;
    const preparation = new AbortController();
    this.preparation = preparation;
    this.prepare(hand, preparation.signal).then(() => {
      if (preparation.signal.aborted) return;
      this.prepared = true;
      this.reveal();
    });
  }

  exitComplete = (): void => {
    if (this.snapshot.phase !== 'exiting') return;
    this.set({ hand: [], phase: 'preparing' });
    this.reveal();
  };

  enterComplete = (generation: number): void => {
    if (this.snapshot.phase === 'entering' && generation === this.snapshot.generation) this.set({ phase: 'ready' });
  };

  dispose = (): void => {
    this.preparation?.abort();
    this.preparation = null;
    this.prepared = false;
  };

  private reveal(): void {
    if (this.prepared && this.snapshot.phase === 'preparing') this.set({ hand: this.target, phase: 'entering' });
  }

  private set(patch: Partial<OpeningSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
}
