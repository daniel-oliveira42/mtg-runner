/**
 * Consumes ViewSteps one at a time so the board animates the *ordered* history
 * and never shows the final state ahead of the queue (the "wrath on an empty
 * board" bug). `pending` is released to the UI only once the queue is drained.
 *
 * Framework-agnostic: React subscribes via `subscribe` and renders `current`.
 */
import type { GameEvent, PlayerView } from '@mtg-runner/engine';
import type { Pending, ViewStep } from './protocol';

export type { Pending };

export interface QueueSnapshot {
  view: PlayerView | null;
  /** the event currently being animated (null when idle) */
  event: GameEvent | null;
  /** only non-null when the queue is empty — the prompt waits for this */
  pending: Pending;
  /**
   * The engine's latest pending, even while steps are still playing. Layout
   * (mulligan zoom) may react to this; the prompt still waits for `pending`.
   */
  nextPending: Pending;
  queued: number;
}

/** Milliseconds each event holds the board — tune per event type, keep the total per action short. */
export function defaultDuration(e: GameEvent): number {
  switch (e.type) {
    case 'cardMoved':
      return e.reason === 'draw' ? 180 : 320;
    case 'spellCast':
    case 'triggerPushed':
      return 350;
    case 'damageDealt':
      return 260;
    case 'attackersDeclared':
    case 'blockersDeclared':
      return 300;
    case 'gameEnded':
      return 800;
    case 'dieRolled':
      return 1100;
    case 'libraryShuffled':
      return 450;
    case 'countersChanged':
    case 'modifierAdded':
    case 'modifierRemoved':
      return 420;
    case 'designationChanged':
    case 'emblemCreated':
      return 400;
    case 'priorityPassed':
    case 'stepBegan':
      return 0; // no visual — AnimationQueue collapses these without a paint
    default:
      return 120;
  }
}

export class AnimationQueue {
  private queue: ViewStep[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: QueueSnapshot = { view: null, event: null, pending: null, nextPending: null, queued: 0 };
  private heldPending: Pending = null;
  /** Adopted on drain/flush — the board after silent stepBegan events. */
  private heldView: PlayerView | null = null;
  private hasHeldView = false;
  private listeners = new Set<() => void>();

  constructor(private duration: (e: GameEvent) => number = defaultDuration, private speed = 1) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getSnapshot(): QueueSnapshot {
    return this.snapshot;
  }

  /** Called with each `steps` message from the Worker. */
  push(steps: ViewStep[], pending: Pending, view?: PlayerView | null): void {
    this.queue.push(...steps);
    this.heldPending = pending; // the latest pending always wins
    if (view !== undefined) {
      this.heldView = view;
      this.hasHeldView = true;
    }
    if (!this.timer) this.next();
    else this.set({ queued: this.queue.length });
  }

  /**
   * Drop whatever is queued and adopt `view` as the board. Used when the queued
   * views stopped being valid: the viewer changed (they were projected for the
   * old one) or a new game started.
   */
  replace(view: PlayerView | null, pending: Pending): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
    this.heldPending = pending;
    this.heldView = view;
    this.hasHeldView = true;
    this.set({ view, event: null, pending, queued: 0 });
  }

  /** Skip all animations (e.g. the user clicked "fast forward"). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const last = this.queue[this.queue.length - 1];
    this.queue = [];
    const view = this.hasHeldView ? this.heldView : (last?.view ?? this.snapshot.view);
    this.set({ view, event: null, pending: this.heldPending, queued: 0 });
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  private next(): void {
    while (true) {
      const step = this.queue.shift();
      if (!step) {
        this.timer = null;
        this.set({
          view: this.hasHeldView ? this.heldView : this.snapshot.view,
          event: null,
          pending: this.heldPending,
          queued: 0,
        });
        return;
      }
      // ADR-045: the host skips project() for events that never paint
      // (priorityPassed/stepBegan) — most of a yield burst. Keep the view we
      // already have instead of blanking the board.
      const view = step.view ?? this.snapshot.view;
      const ms = this.duration(step.event) / this.speed;
      if (ms > 0) {
        this.set({ view, event: step.event, pending: null, queued: this.queue.length });
        this.timer = setTimeout(() => this.next(), ms);
        return;
      }
      // Zero-duration events still advance the held view (so drain shows the
      // real board) but must not notify: setTimeout(0) used to yield a paint
      // of each auto-passed window, flashing "Prioridade" around the table.
      this.snapshot = {
        ...this.snapshot,
        view,
        event: step.event,
        pending: null,
        queued: this.queue.length,
        nextPending: this.heldPending,
      };
    }
  }

  private set(patch: Partial<QueueSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, nextPending: this.heldPending };
    for (const l of this.listeners) l();
  }
}
