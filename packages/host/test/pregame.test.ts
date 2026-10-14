/**
 * ADR-051 through the real Host: several seats can each have their own open
 * pregame request, `Host.submit` serializes concurrent calls instead of
 * racing on `this.state`, a bot behind a still-deciding human resolves right
 * away, and none of it ever becomes a rewind target.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project, type Action, type Choice, type DecisionRequest, type GameConfig, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host, type FromWorker } from '@mtg-runner/host';

/** The laziest legal choice for whatever `req` asks — enough to walk into turn 1 without playing the game. */
function passively(req: DecisionRequest): Choice {
  switch (req.kind) {
    case 'startingRoll':
      return { kind: 'startingRoll' };
    case 'mulligan':
      return { kind: 'mulligan', keep: true };
    default:
      return { kind: 'pass' };
  }
}

async function driveUntil(host: Host, stop: () => boolean, max = 200): Promise<void> {
  for (let i = 0; i < max; i++) {
    const state = host.getState()!;
    if (stop()) return;
    const req = state.pending!;
    await host.submit({ type: 'decide', seat: req.seat, decisionId: req.id, choice: passively(req) } satisfies Action);
  }
  throw new Error(`driveUntil: passou de ${max} decisões sem parar`);
}

function config(extra: Partial<GameConfig> = {}): GameConfig {
  return {
    seed: 1,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
      { name: 'C', deck: fixtures.RED_AGGRO },
    ],
    startingPlayer: 'd20',
    ...extra,
  };
}

describe('Host pregame (ADR-051)', () => {
  it('two humans decide their own d20 roll without awaiting each other — neither submit clobbers the other', async () => {
    const sinkA: FromWorker[] = [];
    const sinkB: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sinkA.push(m));
    host.connect(1 as Seat, (m) => sinkB.push(m));
    host.connect(2 as Seat, () => {});
    await host.create(config());

    const reqA = project(host.getState()!, 0).pending!;
    const reqB = project(host.getState()!, 1).pending!;
    expect(reqA).toMatchObject({ seat: 0, kind: 'startingRoll' });
    expect(reqB).toMatchObject({ seat: 1, kind: 'startingRoll' });

    // fire both WITHOUT awaiting the first — this is the race the queue exists for
    const pA = host.submit({ type: 'decide', seat: 0, decisionId: reqA.id, choice: { kind: 'startingRoll' } });
    const pB = host.submit({ type: 'decide', seat: 1, decisionId: reqB.id, choice: { kind: 'startingRoll' } });
    await Promise.all([pA, pB]);

    expect(sinkA.some((m) => m.type === 'error')).toBe(false);
    expect(sinkB.some((m) => m.type === 'error')).toBe(false);
    // both rolls landed — seat 2 (the only one left) is the only one still deciding
    expect(host.getState()!.firstPlayer!.rolls.map((r) => r.seat).sort()).toEqual([0, 1]);
    expect(host.getState()!.open.map((r) => r.seat)).toEqual([2]);
  });

  it("a bot behind a still-rolling human resolves right away, not only after the human's own click", async () => {
    const host = new Host({ bots: new Map([[2 as Seat, new LinearBot(2 as Seat)]]) });
    host.connect(0 as Seat, () => {});
    host.connect(1 as Seat, () => {});
    // no sink/bot for seat... wait, seat 2 IS a bot; seats 0/1 are the humans.
    await host.create(config());

    // seat 0 sorts first (default startingPlayer 0 before the roll settles it) and hasn't acted —
    // the bot at seat 2 must already have rolled, not be waiting behind seat 0.
    expect(host.getState()!.firstPlayer!.rolls.some((r) => r.seat === 2)).toBe(true);
    expect(host.getState()!.open.map((r) => r.seat)).toEqual([0, 1]);
  });

  it('the pregame never becomes a rewind anchor — the earliest one available is already turn 1', async () => {
    const sinkA: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sinkA.push(m));
    host.connect(1 as Seat, () => {});
    host.connect(2 as Seat, () => {});
    await host.create(config());

    await driveUntil(host, () => host.getState()!.turn.number >= 1);
    expect(host.getState()!.turn.number).toBeGreaterThanOrEqual(1);
    // a few more decisions into turn 1, so the ring actually has entries to check
    await driveUntil(host, () => host.getState()!.pending!.kind === 'priority' && host.getState()!.turn.step !== 'untap');

    const anchors = sinkA
      .filter((m): m is Extract<FromWorker, { type: 'steps' | 'view' }> => m.type === 'steps' || m.type === 'view')
      .at(-1)!.anchors;
    expect(anchors.length).toBeGreaterThan(0);
    const earliest = anchors[0]!;
    const owner = earliest.seat ?? (host.getState()!.pending!.seat as Seat);
    await host.requestRewind(owner, earliest.seq);
    expect(host.getState()!.turn.number).toBeGreaterThanOrEqual(1); // never landed back in the pregame
    expect(sinkA.find((m) => m.type === 'error')).toBeUndefined();
  });
});
