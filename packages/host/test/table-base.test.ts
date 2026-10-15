/**
 * Base fixes for the hand-played table through the real Host (polimento 0.5b):
 * two counter clicks sent at once both land, and a refused action is reported
 * only to the seat that sent it.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project, type GameConfig, type Seat } from '@mtg-runner/engine';
import { Host, type FromWorker } from '@mtg-runner/host';

function config(): GameConfig {
  return {
    seed: 3,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
      { name: 'C', deck: fixtures.GREEN_STOMPY },
    ],
    play: 'table',
  };
}

async function table(): Promise<{ host: Host; sinks: FromWorker[][] }> {
  const host = new Host();
  const sinks: FromWorker[][] = [[], [], []];
  sinks.forEach((sink, seat) => host.connect(seat as Seat, (m) => sink.push(m)));
  await host.create(config());
  for (const seat of [0, 1, 2] as Seat[]) {
    const req = project(host.getState()!, seat).pending!;
    await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
  }
  for (const sink of sinks) sink.length = 0;
  return { host, sinks };
}

describe('Host table base fixes', () => {
  it('two +1 poison clicks sent at the same moment add up to 2', async () => {
    const { host, sinks } = await table();
    const click = { type: 'manual.adjustPlayerCounter', player: 2 as Seat, counter: 'poison', delta: 1 } as const;
    // neither waits for the other's view: both were sent seeing 0
    await Promise.all([host.submit({ ...click, seat: 0 }), host.submit({ ...click, seat: 1 })]);
    expect(host.getState()!.players[2]!.counters.poison).toBe(2);
    expect(sinks.flat().some((m) => m.type === 'error')).toBe(false);
  });

  it('a refused action errors only to its author', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.adjustPlayerCounter', seat: 1, player: 9 as Seat, counter: 'poison', delta: 1 });
    expect(sinks[1]!.filter((m) => m.type === 'error')).toHaveLength(1);
    expect(sinks[0]!.some((m) => m.type === 'error')).toBe(false);
    expect(sinks[2]!.some((m) => m.type === 'error')).toBe(false);
  });

  it('with no sink for the author (local god view), the error still reaches the table', async () => {
    const host = new Host();
    const god: FromWorker[] = [];
    host.connect('god', (m) => god.push(m));
    await host.create({ ...config(), play: 'scripted' });
    await host.submit({ type: 'manual.adjustPlayerCounter', seat: 1, player: 9 as Seat, counter: 'poison', delta: 1 });
    expect(god.some((m) => m.type === 'error')).toBe(true);
  });
});
