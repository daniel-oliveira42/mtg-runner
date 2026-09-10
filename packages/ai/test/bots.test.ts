import { describe, expect, it } from 'vitest';
import { fixtures, runGame, type GameConfig } from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';

const config = (seed: number, a = fixtures.RED_AGGRO, b = fixtures.GREEN_STOMPY): GameConfig => ({
  seed,
  format: 'freeform',
  defs: fixtures.ALL_FIXTURES,
  players: [
    { name: 'red', deck: a, manualAllowed: false },
    { name: 'green', deck: b, manualAllowed: false },
  ],
});

describe('LinearBot', () => {
  it('two linear bots finish a game, and the same seed replays identically', async () => {
    const play = () => runGame(config(2024), [new LinearBot(0), new LinearBot(1)], { maxDecisions: 4000 });
    const a = await play();
    const b = await play();
    expect(a.state.over).not.toBeNull();
    expect(a.state.over!.winner).not.toBeNull();
    expect(a.state.turn.number).toBeLessThan(40);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
    expect(a.decisions).toBe(b.decisions);
  });

  it('a cautious bot and an aggressive bot both play legal games across seeds', async () => {
    for (const seed of [1, 2, 3]) {
      const r = await runGame(config(seed, fixtures.WHITE_WEENIE, fixtures.RED_AGGRO), [new LinearBot(0, { cautious: true }), new LinearBot(1)], {
        maxDecisions: 4000,
      });
      expect(r.state.over).not.toBeNull();
    }
  });
});

describe('RandomController (fuzzer)', () => {
  it('never produces an illegal choice over several seeds', async () => {
    for (const seed of [10, 11, 12, 13, 14]) {
      const r = await runGame(config(seed, fixtures.WHITE_WEENIE, fixtures.GREEN_STOMPY), [new RandomController(seed), new RandomController(seed + 100)], {
        maxDecisions: 3000,
      });
      // either someone won, or the safety valve was not hit (runGame throws on illegal choices)
      expect(r.decisions).toBeLessThanOrEqual(3000);
    }
  });
});
