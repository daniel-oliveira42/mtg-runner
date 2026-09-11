import { describe, expect, it } from 'vitest';
import { fixtures, runGame, type GameConfig, type GameEvent } from '@mtg-runner/engine';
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

/** Every fixture with an activated or mana ability, plus enough of each color to cast them all. */
const ACTIVATED_DECK = fixtures.deck([
  [fixtures.MOUNTAIN, 10],
  [fixtures.FOREST, 8],
  [fixtures.SWAMP, 8],
  [fixtures.TEST_DORK, 6],
  [fixtures.TEST_PINGER, 6],
  [fixtures.TEST_RECLAIMER, 6],
  [fixtures.TEST_TINKERER, 6],
]);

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

  it('actually uses activated abilities, not just spells', async () => {
    const activated: GameEvent[] = [];
    await runGame(config(5, ACTIVATED_DECK, ACTIVATED_DECK), [new LinearBot(0), new LinearBot(1)], {
      maxDecisions: 4000,
      onStep: (s) => {
        if (s.event.type === 'abilityActivated') activated.push(s.event);
      },
    });
    // Test Reclaimer (sacrifice: draw) and Test Tinkerer ({1},{T}: draw) both need
    // no target and no board state to be worth firing — a linear bot with either
    // in play should use it rather than let it sit inert.
    expect(activated.length).toBeGreaterThan(0);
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

  it('never produces an illegal choice with activated and mana abilities on the board', async () => {
    // regression: a `kind: 'activate'` priority option used to fall through this
    // controller's else-branch and come back as an illegal `cast` choice.
    for (const seed of [20, 21, 22]) {
      const r = await runGame(config(seed, ACTIVATED_DECK, ACTIVATED_DECK), [new RandomController(seed), new RandomController(seed + 100)], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3000);
    }
  });
});
