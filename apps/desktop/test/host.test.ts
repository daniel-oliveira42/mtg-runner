/**
 * Host proves, without any real transport, that "one host serves N seats"
 * works: each connected seat gets only its own projection, never another
 * seat's hidden information or full decision options.
 */
import { describe, expect, it } from 'vitest';
import { apply, createGame, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host } from '../src/game/host';
import type { FromWorker } from '../src/game/protocol';
import { BOT_SEATS, SEATS, tableConfig, YOU } from '../src/game/setup';

/** Same pregame shortcut drive.test.ts uses: keep every seat's opening hand. */
function keepAllHands(r: StepResult): StepResult {
  const steps = [...r.steps];
  let cur = r;
  while (cur.pending?.kind === 'mulligan') {
    cur = apply(cur.state, { type: 'decide', seat: cur.pending.seat, decisionId: cur.pending.id, choice: { kind: 'mulligan', keep: true } });
    steps.push(...cur.steps);
  }
  return { ...cur, steps };
}

function botsOnly(): Map<Seat, PlayerController> {
  return new Map(BOT_SEATS.map((s) => [s, new LinearBot(s)]));
}

describe('Host (multi-client projection fan-out)', () => {
  it('delivers each connected seat only its own view and pending, end to end', async () => {
    const host = new Host({ bots: botsOnly() });
    const inboxes = new Map<Seat | 'god', FromWorker[]>();
    for (const seat of [...SEATS, 'god' as const]) {
      inboxes.set(seat, []);
      host.connect(seat, (m) => inboxes.get(seat)!.push(m));
    }

    await host.start(keepAllHands(createGame(tableConfig(42, 0))));

    const last = (seat: Seat | 'god') => {
      const box = inboxes.get(seat)!;
      const steps = box.filter((m): m is Extract<FromWorker, { type: 'steps' }> => m.type === 'steps');
      return steps[steps.length - 1]!;
    };

    // drive() stops at YOU's first real decision (main1 priority, per drive.test.ts)
    const mine = last(YOU);
    expect(mine.pending).not.toBeNull();
    expect(mine.pending!.seat).toBe(YOU);
    expect('options' in mine.pending!).toBe(true); // full DecisionRequest for the decider

    for (const other of BOT_SEATS) {
      const theirs = last(other);
      expect(theirs.pending).not.toBeNull();
      expect(theirs.pending!.seat).toBe(YOU);
      expect('options' in theirs.pending!).toBe(false); // PendingSummary only
    }

    // own hand visible to yourself, hidden to everyone else; god sees all
    const myHandInMyInbox = last(YOU).steps.at(-1)!.view.zones[YOU]!.hand;
    expect(myHandInMyInbox.every((c) => !('hidden' in c))).toBe(true);

    const otherSeat = BOT_SEATS[0]!;
    const myHandInTheirInbox = last(otherSeat).steps.at(-1)!.view.zones[YOU]!.hand;
    expect(myHandInTheirInbox.every((c) => 'hidden' in c)).toBe(true);

    const myHandInGodInbox = last('god').steps.at(-1)!.view.zones[YOU]!.hand;
    expect(myHandInGodInbox.every((c) => !('hidden' in c))).toBe(true);
  });

  it('rejects an action from a seat that does not exist', async () => {
    const host = new Host({ bots: botsOnly() });
    const messages: FromWorker[] = [];
    host.connect(YOU, (m) => messages.push(m));
    await host.start(keepAllHands(createGame(tableConfig(42, 0))));

    await host.submit({ type: 'decide', seat: 99 as Seat, decisionId: 0, choice: { kind: 'pass' } });

    expect(messages.some((m) => m.type === 'error')).toBe(true);
  });

  it('a late connect gets caught up with the board as it is now, not a blank one', async () => {
    const host = new Host({ bots: botsOnly() });
    const early: FromWorker[] = [];
    host.connect(YOU, (m) => early.push(m));
    await host.start(keepAllHands(createGame(tableConfig(42, 0))));

    const late: FromWorker[] = [];
    host.connect(1, (m) => late.push(m));

    expect(late).toHaveLength(1);
    expect(late[0]!.type).toBe('view');
  });
});
