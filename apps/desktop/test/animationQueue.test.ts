/**
 * The queue is what makes ADR-002 real: the board must show steps[i].state while
 * steps[i].event plays, and the prompt must not appear before the queue drains.
 * Steps here are produced by the real engine, so the shapes are the real ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apply, createGame, fixtures, project, type StepResult } from '@mtg-runner/engine';
import { AnimationQueue, defaultDuration } from '../src/game/animationQueue';
import type { Pending, ViewStep } from '../src/game/protocol';

/** Keeps every seat's opening hand, accumulating steps along the way, so the steps run past the pregame mulligan gate. */
function keepBothHands(r: StepResult): StepResult['steps'] {
  const steps = [...r.steps];
  let cur = r;
  while (cur.pending?.kind === 'mulligan') {
    cur = apply(cur.state, { type: 'decide', seat: cur.pending.seat, decisionId: cur.pending.id, choice: { kind: 'mulligan', keep: true } });
    steps.push(...cur.steps);
  }
  return steps;
}

function realSteps(): ViewStep[] {
  const r = createGame({
    seed: 42,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY, manualAllowed: false },
    ],
  });
  return keepBothHands(r).map((s, i) => ({ event: s.event, view: project(s.state, 0), seq: i }));
}

const PENDING = { id: 9, seat: 0, kind: 'priority' } as unknown as NonNullable<Pending>;
const FIXED = 100;

describe('AnimationQueue', () => {
  let steps: ViewStep[];

  beforeEach(() => {
    vi.useFakeTimers();
    steps = realSteps();
    expect(steps.length).toBeGreaterThan(5); // gameStarted + 14 draws + turn/step events
  });
  afterEach(() => vi.useRealTimers());

  const queue = () => new AnimationQueue(() => FIXED);

  it('keeps the painted view identity at drain while publishing event/pending and every fact', () => {
    const q = queue();
    const step = steps.at(-1)!;
    const final = structuredClone(step.view!);
    const consumed: number[] = [];
    q.onConsume((batch) => consumed.push(...batch.map((s) => s.seq)));
    q.push([step], PENDING, final);
    expect(q.getSnapshot().view).toBe(step.view);
    vi.advanceTimersByTime(FIXED);
    expect(q.getSnapshot().view).toBe(step.view);
    expect(q.getSnapshot().view).not.toBe(final);
    expect(q.getSnapshot().event).toBeNull();
    expect(q.getSnapshot().pending).toBe(PENDING);
    expect(q.getSnapshot().queued).toBe(0);
    expect(consumed).toEqual([step.seq]);
  });

  it('adopts changed final timing and silent final state instead of keeping stale visuals', () => {
    const q = queue();
    const step = steps.at(-1)!;
    const final = structuredClone(step.view!);
    final.turn.step = final.turn.step === 'end' ? 'main1' : 'end';
    final.timing = { tableStartedAt: 1, turnStartedAt: 2, endedAt: null };
    q.push([step, { event: { type: 'priorityPassed', seat: 0 }, seq: 999, holdMs: 0 }], null, final);
    vi.runAllTimers();
    expect(q.getSnapshot().view).toEqual(final);
  });

  it('uses the newest final view when another batch arrives during playback', () => {
    const q = queue();
    const step = steps.at(-1)!;
    q.push([step], null, structuredClone(step.view!));
    const changed = structuredClone(step.view!);
    changed.players[0]!.life--;
    const next = { ...step, seq: 999, view: changed };
    q.push([next], PENDING, structuredClone(changed));
    vi.runAllTimers();
    expect(q.getSnapshot().view).toEqual(changed);
    expect(q.getSnapshot().pending).toBe(PENDING);
  });

  it('keeps replace and flush identities and epochs intact for rewind and skips', () => {
    const q = queue();
    const step = steps.at(-1)!;
    const final = structuredClone(step.view!);
    q.push([step], null, final);
    q.flush();
    expect(q.getSnapshot().view).toEqual(final);
    const epoch = q.getSnapshot().epoch;
    const rewind = structuredClone(final);
    q.replace(rewind, null);
    expect(q.getSnapshot().view).toEqual(rewind);
    expect(q.getSnapshot().epoch).toBe(epoch + 1);
  });

  it('updates the board before publishing consumed facts, including flush', () => {
    const q = queue();
    const seen: number[] = [];
    q.onConsume((consumed) => {
      expect(q.getSnapshot().view).toBe(consumed.at(-1)?.view);
      seen.push(...consumed.map((s) => s.seq));
    });
    q.push(steps, null);
    q.flush();
    expect(seen).toEqual(steps.map((s) => s.seq));
  });

  it('surfaces the opening mulligan as nextPending on the first deal step', () => {
    const r = createGame({
      seed: 42,
      format: 'freeform',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'A', deck: fixtures.RED_AGGRO },
        { name: 'B', deck: fixtures.GREEN_STOMPY, manualAllowed: false },
      ],
    });
    expect(r.pending).toMatchObject({ kind: 'mulligan', seat: 0 });
    const opening = r.steps.map((s, i) => ({ event: s.event, view: project(s.state, 0), seq: i }));
    const q = queue();
    q.push(opening, r.pending);
    expect(q.getSnapshot().pending).toBeNull();
    expect(q.getSnapshot().nextPending).toMatchObject({ kind: 'mulligan', seat: 0 });
    expect(q.getSnapshot().view).not.toBeNull();
  });

  it('holds the pending decision until the queue drains', () => {
    const q = queue();
    q.push(steps, PENDING);

    expect(q.getSnapshot().pending).toBeNull();
    expect(q.getSnapshot().nextPending).toBe(PENDING);
    vi.advanceTimersByTime(FIXED * (steps.length - 1));
    expect(q.getSnapshot().pending).toBeNull();
    expect(q.getSnapshot().nextPending).toBe(PENDING);
    expect(q.getSnapshot().queued).toBe(0);

    vi.advanceTimersByTime(FIXED); // the last step's dwell expires
    expect(q.getSnapshot().pending).toBe(PENDING);
    expect(q.getSnapshot().nextPending).toBe(PENDING);
    expect(q.getSnapshot().event).toBeNull();
  });

  it('advances one event at a time, showing the state of that event', () => {
    const q = queue();
    q.push(steps, null);

    for (let i = 0; i < steps.length; i++) {
      expect(q.getSnapshot().event).toBe(steps[i]!.event);
      expect(q.getSnapshot().view).toEqual(steps[i]!.view);
      vi.advanceTimersByTime(FIXED);
    }
    // drained: the last view stays on screen, no event is playing
    expect(q.getSnapshot().view).toEqual(steps[steps.length - 1]!.view);
    expect(q.getSnapshot().event).toBeNull();
  });

  it('never shows the final view while earlier events are still queued', () => {
    const q = queue();
    const last = steps[steps.length - 1]!.view;
    q.push(steps, PENDING);

    for (let i = 0; i < steps.length - 1; i++) {
      expect(q.getSnapshot().view).not.toEqual(last);
      vi.advanceTimersByTime(FIXED);
    }
    expect(q.getSnapshot().view).toEqual(last);
  });

  it('flush() jumps to the last view and releases the pending decision', () => {
    const q = queue();
    q.push(steps, PENDING);
    vi.advanceTimersByTime(FIXED); // one step in

    q.flush();
    expect(q.getSnapshot().view).toEqual(steps[steps.length - 1]!.view);
    expect(q.getSnapshot().pending).toBe(PENDING);
    expect(q.getSnapshot().queued).toBe(0);
    expect(q.getSnapshot().event).toBeNull();
  });

  // the log (useTable.ts) must not lose what a flush jumped over
  it('flush() hands over the events it skipped, once', () => {
    const q = queue();
    q.push(steps, PENDING);
    vi.advanceTimersByTime(FIXED); // one step in: steps[0] animated, steps[1] showing

    q.flush();
    expect(q.getSnapshot().skipped).toEqual(steps.slice(2).map((s) => s.event));
    q.push(steps.slice(0, 1), PENDING);
    expect(q.getSnapshot().skipped).toEqual([]);
  });

  it('appends steps pushed while it is still draining, and the latest pending wins', () => {
    const q = queue();
    const [head, ...tail] = [steps.slice(0, 3), steps.slice(3)];
    q.push(head, null);
    expect(q.getSnapshot().queued).toBe(2);

    q.push(tail[0]!, PENDING);
    expect(q.getSnapshot().queued).toBe(steps.length - 1);
    expect(q.getSnapshot().pending).toBeNull();

    vi.advanceTimersByTime(FIXED * steps.length);
    expect(q.getSnapshot().pending).toBe(PENDING);
    expect(q.getSnapshot().view).toEqual(steps[steps.length - 1]!.view);
  });

  it('replace() drops the queue and adopts the given view', () => {
    const q = queue();
    q.push(steps, PENDING);
    vi.advanceTimersByTime(FIXED);
    expect(q.getSnapshot().queued).toBeGreaterThan(0);

    const godView = steps[0]!.view ?? null;
    q.replace(godView, null);
    expect(q.getSnapshot().view).toEqual(godView);
    expect(q.getSnapshot().queued).toBe(0);
    expect(q.getSnapshot().pending).toBeNull();
    expect(q.getSnapshot().event).toBeNull();

    // the dropped steps must not resurrect on the next tick
    vi.advanceTimersByTime(FIXED * steps.length);
    expect(q.getSnapshot().view).toEqual(godView);
  });

  it('drains zero-duration events synchronously (priorityPassed, stepBegan)', () => {
    const q = new AnimationQueue(defaultDuration);
    const zero = steps.filter((s) => defaultDuration(s.event) === 0);
    expect(zero.length).toBeGreaterThan(0);

    q.push(zero, PENDING);
    // no timer: a paint per auto-pass was the flicker
    expect(q.getSnapshot().pending).toBe(PENDING);
    expect(q.getSnapshot().queued).toBe(0);
    expect(q.getSnapshot().event).toBeNull();
    expect(q.getSnapshot().view).toEqual(zero[zero.length - 1]!.view);
  });

  it('does not paint zero-duration events between visuals', () => {
    const q = new AnimationQueue(defaultDuration);
    const visual = steps.filter((s) => defaultDuration(s.event) > 0);
    const zero = steps.filter((s) => defaultDuration(s.event) === 0);
    expect(visual.length).toBeGreaterThan(1);
    expect(zero.length).toBeGreaterThan(0);

    const painted: Array<string | 'idle'> = [];
    q.subscribe(() => {
      painted.push(q.getSnapshot().event?.type ?? 'idle');
    });
    q.push([zero[0]!, visual[0]!, ...zero.slice(1, 3), visual[1]!], PENDING);

    expect(q.getSnapshot().event).toBe(visual[0]!.event);
    expect(painted).toEqual([visual[0]!.event.type]);

    vi.advanceTimersByTime(defaultDuration(visual[0]!.event));
    expect(q.getSnapshot().event).toBe(visual[1]!.event);
    expect(painted).toEqual([visual[0]!.event.type, visual[1]!.event.type]);
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const q = queue();
    let calls = 0;
    const off = q.subscribe(() => calls++);
    q.push(steps.slice(0, 2), null);
    expect(calls).toBeGreaterThan(0);

    off();
    const before = calls;
    vi.advanceTimersByTime(FIXED * 3);
    expect(calls).toBe(before);
  });

  it('ADR-045: a step with no view keeps whatever view is already showing', () => {
    const q = queue();
    const first = steps[0]!;
    q.push([first], null);
    vi.advanceTimersByTime(FIXED);
    expect(q.getSnapshot().view).toEqual(first.view);

    // the host skips project() for events that never paint (priorityPassed,
    // stepBegan) — the queue must not blank the board when `view` is absent
    const noView: ViewStep = { event: steps[1]!.event, seq: steps[1]!.seq };
    q.push([noView], null);
    expect(q.getSnapshot().view).toEqual(first.view);
  });

  it('adopts the burst-final view on drain so silent stepBegan does not leave the board on the last painted step', () => {
    const q = new AnimationQueue(defaultDuration);
    const first = steps[0]!;
    const later = steps[1]!.view!;
    expect(later).not.toBe(first.view);

    q.push([first], null);
    vi.advanceTimersByTime(defaultDuration(first.event) || FIXED);
    expect(q.getSnapshot().view).toEqual(first.view);

    const silent: ViewStep = { event: { type: 'stepBegan', step: 'main1', active: 0 }, seq: 99 };
    q.push([silent], PENDING, later);
    expect(q.getSnapshot().pending).toBe(PENDING);
    expect(q.getSnapshot().view).toEqual(later);
  });

  it('ADR-051: a batch that settles back on the SAME pending id stays visible through it', () => {
    const q = queue();
    q.push(steps.slice(0, 2), PENDING);
    vi.advanceTimersByTime(FIXED * 2);
    expect(q.getSnapshot().pending).toBe(PENDING); // your own prompt, drained and showing

    // another seat's simultaneous decision (e.g. their own mulligan) sends a
    // burst too — your own request never changed, so it must not blank out
    // for the ~duration of THEIR animation.
    q.push(steps.slice(2, 5), PENDING);
    expect(q.getSnapshot().pending).toBe(PENDING);
    vi.advanceTimersByTime(FIXED);
    expect(q.getSnapshot().pending).toBe(PENDING); // still mid-animation, still visible
    vi.advanceTimersByTime(FIXED * 2);
    expect(q.getSnapshot().pending).toBe(PENDING); // drained, unchanged
  });

  it('ADR-051: a batch that settles on a DIFFERENT pending id still blanks during it', () => {
    const q = queue();
    const OTHER = { id: 10, seat: 1, kind: 'priority' } as unknown as NonNullable<Pending>;
    q.push(steps.slice(0, 2), PENDING);
    vi.advanceTimersByTime(FIXED * 2);
    expect(q.getSnapshot().pending).toBe(PENDING);

    // this time it really is a different decision (yours was just answered)
    q.push(steps.slice(2, 5), OTHER);
    expect(q.getSnapshot().pending).toBeNull();
    vi.advanceTimersByTime(FIXED);
    expect(q.getSnapshot().pending).toBeNull(); // still animating the transition
    vi.advanceTimersByTime(FIXED * 2);
    expect(q.getSnapshot().pending).toBe(OTHER); // only revealed once drained
  });

  // The impact overlay (ImpactLayer.tsx) clears itself on a new epoch: a skip
  // must bump it, plain playback must not.
  it('bumps the epoch on flush and replace, never while playing', () => {
    const q = queue();
    const start = q.getSnapshot().epoch;
    q.push(steps, PENDING);
    vi.advanceTimersByTime(FIXED * 3);
    expect(q.getSnapshot().epoch).toBe(start);
    q.flush();
    expect(q.getSnapshot().epoch).toBe(start + 1);
    expect(q.getSnapshot().event).toBeNull();
    q.replace(null, null);
    expect(q.getSnapshot().epoch).toBe(start + 2);
  });

  it('plays a long batch (a round of bot turns) instead of skipping it', () => {
    const q = queue();
    const silent = { event: { type: 'priorityPassed', seat: 1 }, seq: 0 } as unknown as ViewStep;
    const burst = Array.from({ length: 300 }, (_, i) => (i % 10 === 0 ? { ...steps[1]!, seq: i } : { ...silent, seq: i }));
    q.push(burst, PENDING);
    expect(q.getSnapshot().pending).toBeNull();
    expect(q.getSnapshot().event).not.toBeNull();
    expect(q.getSnapshot().queued).toBeGreaterThan(0);
  });

  it('still skips everything on a loop break (ADR-052)', () => {
    const q = queue();
    const start = q.getSnapshot().epoch;
    q.push(steps, { id: 3, seat: 0, kind: 'loopBreak' } as unknown as NonNullable<Pending>);
    expect(q.getSnapshot().queued).toBe(0);
    expect(q.getSnapshot().epoch).toBe(start + 1);
  });

  it('opens your own library sheet at once, skipping what is still queued', () => {
    const q = queue();
    q.push(steps, null); // other seats' gestures, still animating
    expect(q.getSnapshot().queued).toBeGreaterThan(0);
    const mine = { id: 4, seat: 0, kind: 'librarySearch' } as unknown as NonNullable<Pending>;
    const opened = { ...steps.at(-1)!, seq: 999 };
    q.push([opened], mine, opened.view);
    expect(q.getSnapshot().queued).toBe(0);
    expect(q.getSnapshot().pending).toBe(mine);
    expect(q.getSnapshot().view).toEqual(opened.view);
  });

  it('keeps playing the queue when another seat opens its library', () => {
    const q = queue();
    q.push(steps, null);
    const theirs = { id: 4, seat: 1, kind: 'arrangeTop' } as unknown as NonNullable<Pending>;
    q.push([{ ...steps.at(-1)!, seq: 999 }], theirs);
    expect(q.getSnapshot().queued).toBeGreaterThan(0);
    expect(q.getSnapshot().pending).toBeNull();
  });

  it('keeps the impact holds inside their budget', () => {
    const at = { stackId: 1, objectId: 1, cardId: 1, name: 'x', scripted: true, fromZone: 'hand' as const, targets: [], x: 0 };
    expect(defaultDuration({ type: 'spellCast', seat: 0, ...at })).toBeLessThanOrEqual(500);
    expect(
      defaultDuration({ type: 'damageDealt', source: 1, target: { kind: 'player', seat: 1 }, amount: 3, combat: true, deathtouch: false, lifelink: false }),
    ).toBeLessThanOrEqual(420);
    expect(defaultDuration({ type: 'attackersDeclared', seat: 0, attackers: [] })).toBeLessThanOrEqual(400);
    expect(defaultDuration({ type: 'blockersDeclared', seat: 1, blockers: [] })).toBeLessThanOrEqual(400);
    expect(defaultDuration({ type: 'priorityPassed', seat: 0 } as never)).toBe(0);
    expect(defaultDuration({ type: 'stepBegan', step: 'upkeep' } as never)).toBe(0);
  });

  it('gives counter and modifier events time for a flyover', () => {
    expect(defaultDuration({ type: 'countersChanged', objectId: 1, counter: '+1/+1', delta: 1, total: 1 })).toBe(420);
    expect(
      defaultDuration({
        type: 'modifierAdded',
        objectId: 1,
        modifier: { id: 1, source: 'effect', power: 2, toughness: 2, until: 'endOfTurn' },
      }),
    ).toBe(420);
    expect(defaultDuration({ type: 'modifierRemoved', objectId: 1, modifierId: 1 })).toBe(420);
  });
});

describe('defaultDuration for dice', () => {
  const viewer0 = { viewer: 0 } as unknown as Parameters<typeof defaultDuration>[1];

  it('holds your own roll long enough for the centre stage, and others a shorter beat', () => {
    const own = defaultDuration({ type: 'dieRolled', seat: 0, sides: 20, result: 7 }, viewer0);
    const theirs = defaultDuration({ type: 'dieRolled', seat: 1, sides: 20, result: 7 }, viewer0);
    expect(own).toBeGreaterThan(theirs);
    expect(theirs).toBeGreaterThan(1100);
    const ownStart = defaultDuration({ type: 'startingRollMade', seat: 0, round: 1, result: 7 }, viewer0);
    const theirStart = defaultDuration({ type: 'startingRollMade', seat: 1, round: 1, result: 7 }, viewer0);
    expect(ownStart).toBeGreaterThan(theirStart);
  });

  it('keeps the quick number for a die with no 3D model', () => {
    expect(defaultDuration({ type: 'dieRolled', seat: 0, sides: 8, result: 3 }, viewer0)).toBe(1100);
  });
});
