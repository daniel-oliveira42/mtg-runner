/**
 * Consumes ViewSteps one at a time so the board animates the *ordered* history
 * and never shows the final state ahead of the queue (the "wrath on an empty
 * board" bug). `pending` is released to the UI only once the queue is drained.
 *
 * Framework-agnostic: React subscribes via `subscribe` and renders `current`.
 */
import type { GameEvent, PlayerView } from '@mtg-runner/engine';
import type { Pending, ViewStep } from './protocol';
import { shareView } from './shareView';

export type { Pending };

/** Client-only dwell override; never sent over the Worker protocol. */
export type PlaybackStep = ViewStep & { holdMs?: number };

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
  /**
   * Bumps every time the queue skips ahead (flush, replace). The impact
   * overlay (ImpactLayer.tsx) clears itself on a new epoch, so a skipped
   * event is never replayed and nothing lingers past a fast-forward.
   */
  epoch: number;
  /**
   * The events a flush jumped over, oldest first — the board skips them, the
   * log must not (useTable.ts). A fresh array on each flush, `NONE` otherwise.
   */
  skipped: readonly GameEvent[];
}

const NONE: readonly GameEvent[] = [];

/** Milliseconds each event holds the board — tune per event type, keep the total per action short. */
export function defaultDuration(e: GameEvent, view?: PlayerView | null): number {
  switch (e.type) {
    case 'cardMoved':
      // ADR-051: every seat's hand is dealt in one burst before the first
      // mulligan prompt even shows — at the normal draw pace that's ~5s of
      // dead time for a 4-seat table before anyone can act.
      if (view && view.turn.number === 0) return 60;
      return e.reason === 'draw' ? 180 : 320;
    // spellCast, damageDealt and the declarations carry the impact overlay's
    // wind-up and contact (ImpactLayer.tsx); its follow-through runs after
    // the hold without blocking the queue.
    case 'spellCast':
      return 480;
    case 'triggerPushed':
      return 350;
    case 'revealed':
      // ImpactLayer's fan rises and starts flipping inside the hold
      return 560;
    case 'abilityActivated':
      return 420;
    case 'spellResolved':
    case 'abilityResolved':
      return 200;
    case 'turnBegan':
      return 300;
    case 'damageDealt':
      return 400;
    case 'lifeChanged':
      return 260;
    case 'attackersDeclared':
    case 'blockersDeclared':
      return 380;
    case 'gameEnded':
      return 800;
    // the die tumbles before it shows the number (dice/DieStage.tsx): your own
    // roll gets the centre stage, anyone else's a shorter compact one or their plate
    case 'dieRolled':
      if (e.sides !== 2 && e.sides !== 6 && e.sides !== 20) return 1100;
      return view && e.seat === view.viewer ? 2700 : 1700;
    case 'startingRollMade':
      return view && e.seat === view.viewer ? 2700 : 1500;
    case 'startingRollTied':
      return 1400;
    case 'startingPlayerChosen':
      return 2200;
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
  private queue: PlaybackStep[] = [];
  private consumptionListeners = new Set<(steps: readonly ViewStep[]) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: QueueSnapshot = { view: null, event: null, pending: null, nextPending: null, queued: 0, epoch: 0, skipped: NONE };
  private heldPending: Pending = null;
  /** Adopted on drain/flush — the board after silent stepBegan events. */
  private heldView: PlayerView | null = null;
  private hasHeldView = false;
  /**
   * ADR-051: the pending shown right before the CURRENT run of steps started
   * animating. Several seats can each have their own open request at once,
   * so another seat's simultaneous decision (their reroll, their bottom)
   * sends a burst of steps too — if it settles back on the SAME id you were
   * already looking at, that decision is still exactly as valid as before,
   * and blanking it for the ~1-2s the burst takes to animate would look like
   * your own prompt vanished for no reason. A genuinely different id (your
   * own decision was just answered) still blanks normally.
   */
  private pendingBeforeBatch: Pending = null;
  private listeners = new Set<() => void>();

  constructor(private duration: (e: GameEvent, view?: PlayerView | null) => number = defaultDuration, private speed = 1) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Every consumed step, including zero-duration steps and fast-forward. */
  onConsume(fn: (steps: readonly ViewStep[]) => void): () => void {
    this.consumptionListeners.add(fn);
    return () => this.consumptionListeners.delete(fn);
  }

  private consumed(steps: readonly ViewStep[]): void {
    if (steps.length) for (const fn of this.consumptionListeners) fn(steps);
  }

  getSnapshot(): QueueSnapshot {
    return this.snapshot;
  }

  /** Called with each `steps` message from the Worker. */
  push(steps: PlaybackStep[], pending: Pending, view?: PlayerView | null): void {
    const wasIdle = !this.timer;
    this.heldPending = pending; // the latest pending always wins
    // Every view arrives as fresh objects (postMessage, JSON). Each one shares
    // what did not change with the view before it, so a tap re-renders the
    // tapped card and not the whole table.
    let base = this.hasHeldView ? this.heldView : this.snapshot.view;
    let final = view;
    steps = steps.map((s) => {
      if (!s.view) return s;
      const shared = shareView(base, s.view);
      base = shared;
      // the wire hands the last step's own view as the final one (host wireDelta.ts)
      if (s.view === view) final = shared;
      return shared === s.view ? s : { ...s, view: shared! };
    });
    if (final !== undefined) {
      this.heldView = shareView(base, final);
      this.hasHeldView = true;
    }
    // Only remember what was on screen at the START of a fresh run of steps —
    // a second push arriving while one is still animating (two seats deciding
    // within the same second) must not move this goalpost mid-flight.
    if (wasIdle) this.pendingBeforeBatch = this.snapshot.pending;
    // A loop break must not wait on hundreds of token animations (ADR-052).
    // A merely long batch (a whole round of bot turns) still plays: pacing.ts
    // already trimmed it to a watchable length.
    if (pending && pending.kind === 'loopBreak') {
      this.queue.push(...steps);
      this.flush();
      return;
    }
    // Your own library sheet opens at once (R12): the queued animations —
    // mostly other seats' gestures — are skipped, not waited on.
    if (this.opensOwnLibrary(pending, view)) {
      this.queue.push(...steps);
      this.flush();
      return;
    }
    this.queue.push(...steps);
    if (wasIdle) this.next();
    else this.set({ queued: this.queue.length });
  }

  /** A library session of the viewer's that is not on screen yet, with something queued ahead of it. */
  private opensOwnLibrary(pending: Pending, view?: PlayerView | null): boolean {
    if (!pending || (pending.kind !== 'librarySearch' && pending.kind !== 'arrangeTop')) return false;
    const viewer = (view ?? this.heldView ?? this.snapshot.view)?.viewer;
    if (pending.seat !== viewer || this.snapshot.pending?.id === pending.id) return false;
    return this.queue.length > 0 || !!this.timer;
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
    this.pendingBeforeBatch = pending;
    // a resync after a drop is mostly the board already on screen
    view = shareView(this.snapshot.view, view);
    this.heldView = view;
    this.hasHeldView = true;
    this.set({ view, event: null, pending, queued: 0, epoch: this.snapshot.epoch + 1 });
  }

  /** Skip all animations (e.g. the user clicked "fast forward"). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const last = this.queue[this.queue.length - 1];
    const skipped = this.queue.map((s) => s.event);
    const consumed = this.queue;
    this.queue = [];
    const view = this.hasHeldView ? this.heldView : (last?.view ?? this.snapshot.view);
    this.set({ view, event: null, pending: this.heldPending, queued: 0, epoch: this.snapshot.epoch + 1, skipped }, consumed);
  }

  getSpeed(): number {
    return this.speed;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  private next(): void {
    const consumed: ViewStep[] = [];
    while (true) {
      const step = this.queue.shift();
      if (!step) {
        this.timer = null;
        this.set({
          view: this.hasHeldView ? shareView(this.snapshot.view, this.heldView) : this.snapshot.view,
          event: null,
          pending: this.heldPending,
          queued: 0,
        }, consumed);
        return;
      }
      // ADR-045: the host skips project() for events that never paint
      // (priorityPassed/stepBegan) — most of a yield burst. Keep the view we
      // already have instead of blanking the board.
      const view = step.view ?? this.snapshot.view;
      consumed.push(step);
      const ms = (step.holdMs ?? this.duration(step.event, view)) / this.speed;
      // ADR-051: this batch is settling back on the exact decision that was
      // already showing — keep it visible instead of blanking it mid-animation.
      const keepPending =
        this.pendingBeforeBatch && this.heldPending && this.pendingBeforeBatch.id === this.heldPending.id
          ? this.pendingBeforeBatch
          : null;
      if (ms > 0) {
        this.set({ view, event: step.event, pending: keepPending, queued: this.queue.length }, consumed);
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
        pending: keepPending,
        queued: this.queue.length,
        nextPending: this.heldPending,
      };
    }
  }

  private set(patch: Partial<QueueSnapshot>, consumed: readonly ViewStep[] = []): void {
    this.snapshot = { ...this.snapshot, skipped: NONE, ...patch, nextPending: this.heldPending };
    this.consumed(consumed);
    for (const l of this.listeners) l();
  }
}
