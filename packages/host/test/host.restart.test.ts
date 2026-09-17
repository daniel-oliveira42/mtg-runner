/**
 * Restarting a networked table: same decks, new seed, sinks stay connected.
 * Unilateral like rewind — everyone hears `restarted` then the new deal.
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
