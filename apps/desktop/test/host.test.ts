/**
 * Host proves, without any real transport, that "one host serves N seats"
 * works: each connected seat gets only its own projection, never another
 * seat's hidden information or full decision options.
 */
import { describe, expect, it } from 'vitest';
import { apply, createGame, fixtures, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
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

    // ADR-045: the host skips project() for events that never paint
    // (priorityPassed/stepBegan), so the batch's LAST step may have no view —
    // scan back for the last one that does.
    const lastView = (msg: Extract<FromWorker, { type: 'steps' }>) => {
      for (let i = msg.steps.length - 1; i >= 0; i--) {
        const v = msg.steps[i]!.view;
        if (v) return v;
      }
      throw new Error('no view in steps batch');
    };

    // drive() stops at YOU's first real decision (main1 priority, per drive.test.ts)
    const mine = last(YOU);
    expect(mine.pending).not.toBeNull();
    expect(mine.pending!.seat).toBe(YOU);
    expect('options' in mine.pending!).toBe(true); // full DecisionRequest for the decider
    expect(mine.view.turn.step).toBe('main1');
    expect(mine.view.turn.active).toBe(YOU);

    for (const other of BOT_SEATS) {
      const theirs = last(other);
      expect(theirs.pending).not.toBeNull();
      expect(theirs.pending!.seat).toBe(YOU);
      expect('options' in theirs.pending!).toBe(false); // PendingSummary only
    }

    // own hand visible to yourself, hidden to everyone else; god sees all
    const myHandInMyInbox = lastView(last(YOU)).zones[YOU]!.hand;
    expect(myHandInMyInbox.every((c) => !('hidden' in c))).toBe(true);

    const otherSeat = BOT_SEATS[0]!;
    const myHandInTheirInbox = lastView(last(otherSeat)).zones[YOU]!.hand;
    expect(myHandInTheirInbox.every((c) => 'hidden' in c)).toBe(true);

    const myHandInGodInbox = lastView(last('god')).zones[YOU]!.hand;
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

    expect(late[0]!.type).toBe('view');
    expect(late.some((m) => m.type === 'presence')).toBe(true);
  });

  function twoHumans() {
    return createGame({
      seed: 1,
      format: 'freeform',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'a', deck: fixtures.RED_AGGRO },
        { name: 'b', deck: fixtures.GREEN_STOMPY },
      ],
    });
  }

  it('lists a disconnected human in presence.away and lets the other pass their priority', async () => {
    const host = new Host();
    const inbox0: FromWorker[] = [];
    const inbox1: FromWorker[] = [];
    await host.start(keepAllHands(twoHumans()));
    host.connect(0, (m) => inbox0.push(m));
    host.connect(1, (m) => inbox1.push(m));

    const pendingSeat = host.getState()!.pending!.seat;
    const other = (pendingSeat === 0 ? 1 : 0) as Seat;
    host.disconnect(pendingSeat);

    const otherInbox = other === 0 ? inbox0 : inbox1;
    const away = [...otherInbox]
      .reverse()
      .find((m): m is Extract<FromWorker, { type: 'presence' }> => m.type === 'presence' && m.away.includes(pendingSeat));
    expect(away?.away).toEqual([pendingSeat]);

    const before = host.getState()!.pending!.id;
    await host.awayAct(other, pendingSeat, 'pass');
    expect(host.getState()!.pending?.id).not.toBe(before);
  });

  it('remaining player can concede an away seat', async () => {
    const host = new Host();
    await host.start(keepAllHands(twoHumans()));
    host.connect(0, () => {});
    host.connect(1, () => {});
    host.disconnect(0);
    await host.awayAct(1, 0, 'concede');
    expect(host.getState()!.players[0]!.lost).toBe(true);
  });

  it('remaining player can install a LinearBot on an away seat', async () => {
    const host = new Host();
    await host.start(keepAllHands(twoHumans()));
    host.connect(0, () => {});
    host.connect(1, () => {});
    const pendingSeat = host.getState()!.pending!.seat;
    const other = (pendingSeat === 0 ? 1 : 0) as Seat;
    host.disconnect(pendingSeat);
    await host.awayAct(other, pendingSeat, 'bot', new LinearBot(pendingSeat));
    expect(host.hasBot(pendingSeat)).toBe(true);
    expect(host.getState()!.pending?.seat).not.toBe(pendingSeat);
  });
});
