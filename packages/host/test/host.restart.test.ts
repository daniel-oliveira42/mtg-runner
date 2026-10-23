/**
 * Restarting a networked table: same decks, new seed, sinks stay connected.
 * Trusted restart operation — network messages first go through restart consent.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, type GameConfig, type Seat } from '@mtg-runner/engine';
import { Host, isRestart, type FromWorker } from '@mtg-runner/host';

function config(seed: number): GameConfig {
  return {
    seed,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
    ],
  };
}

describe('Host.restart', () => {
  it('isRestart only matches the restart message', () => {
    expect(isRestart({ type: 'restart' })).toBe(true);
    expect(isRestart({ type: 'rewind', to: 0 })).toBe(false);
    expect(isRestart({ type: 'apply' })).toBe(false);
    expect(isRestart(null)).toBe(false);
  });

  it('deals a new game to every connected seat and resets history', async () => {
    const sinkA: FromWorker[] = [];
    const sinkB: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sinkA.push(m));
    host.connect(1 as Seat, (m) => sinkB.push(m));
    await host.create(config(42));

    const firstSeed = host.getState()!.seed;
    expect(host.getState()!.pending).not.toBeNull();

    sinkA.length = 0;
    sinkB.length = 0;
    await host.restart(0 as Seat);

    expect(host.getState()!.seed).not.toBe(firstSeed);
    expect(host.getState()!.pending?.kind).toBe('mulligan');

    expect(sinkA.find((m) => m.type === 'restarted')).toMatchObject({ type: 'restarted', by: 0 });
    expect(sinkB.find((m) => m.type === 'restarted')).toMatchObject({ type: 'restarted', by: 0 });
    expect(sinkA.some((m) => m.type === 'steps')).toBe(true);
    expect(sinkB.some((m) => m.type === 'steps')).toBe(true);

    const steps = sinkA.find((m) => m.type === 'steps');
    if (steps?.type === 'steps') {
      expect(steps.anchors.every((a) => a.seq >= 0)).toBe(true);
      // history started over — first event of the new deal is seq 0
      expect(steps.steps[0]?.seq).toBe(0);
    }
  });

  it("starts the new deal from nothing: the old game neither unmasks it nor lands in the rewind ring", async () => {
    const sinkB: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.connect(1 as Seat, (m) => sinkB.push(m));
    const table = { ...config(5), play: 'table' as const };
    await host.create(table);
    for (const seat of [0, 1] as Seat[]) {
      const req = host.getState()!.open.find((r) => r.seat === seat)!;
      await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
    }
    // seat 0's library face up to everyone: the same object ids the new deal draws from
    await host.submit({ type: 'manual.revealTop', seat: 0, count: host.getState()!.zones[0]!.library.length });
    expect(host.getState()!.turn.number).toBe(1);

    sinkB.length = 0;
    await host.restart(0 as Seat, { ...table, seed: 6 });
    const batches = sinkB.filter((m) => m.type === 'steps');
    const dealtTo0 = batches.flatMap((m) => m.steps.map((s) => s.event))
      .filter((e) => e.type === 'cardMoved' && e.owner === 0 && e.to === 'hand');
    expect(dealtTo0).toHaveLength(7);
    expect(dealtTo0.every((e) => e.type === 'cardMoved' && e.cardId === null && e.oldObjectId === null)).toBe(true);
    // nothing of the pregame goes in the ring, and nothing of the game before it either
    expect(batches.at(-1)!.anchors).toEqual([]);
  });

  it('a game dealt from entropy is not dealt again: the bumped restart goes on from its RNG', async () => {
    const seated = () => {
      const h = new Host();
      h.connect(0 as Seat, () => {});
      h.connect(1 as Seat, () => {});
      return h;
    };
    const deal = (h: Host) => {
      const s = h.getState()!;
      return JSON.stringify(s.zones.map((z) => [...z.hand, ...z.library].map((id) => s.objects[id]!.cardId)));
    };
    const host = seated();
    await host.create({ ...config(1), entropy: [11, 22, 33, 44] });
    const first = deal(host);
    const rngAtRestart = host.getState()!.rng.s;
    await host.restart(0 as Seat);
    expect(deal(host)).not.toBe(first);
    const same = seated();
    await same.create({ ...config(1), entropy: rngAtRestart });
    expect(deal(same)).toBe(deal(host));
  });

  it('uses an explicit config seed when the room rebuilt it', async () => {
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.connect(1 as Seat, () => {});
    await host.create(config(1));
    await host.restart(0 as Seat, config(99));
    expect(host.getState()!.seed).toBe(99);
  });

  it('errors when there is no create() config to reuse', async () => {
    const sinkA: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sinkA.push(m));
    await host.restart(0 as Seat);
    expect(sinkA.find((m) => m.type === 'error')).toMatchObject({
      type: 'error',
      message: 'no game to restart',
    });
  });
});
