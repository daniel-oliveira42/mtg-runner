import { describe, expect, it } from 'vitest';
import { createGame, fixtures, rngFromWords } from '@mtg-runner/engine';
import { twoPlayerConfig } from './helpers';

const libraries = (r: ReturnType<typeof createGame>) => JSON.stringify(r.state.zones.map((z) => z.library));

describe('GameConfig.entropy', () => {
  it('starts the RNG from the 128 bits as given, not from the seed', () => {
    const entropy = [0x01234567, 0x89abcdef, 0xdeadbeef, 0x0badf00d] as const;
    const withEntropy = (seed: number) => createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed, entropy }));
    expect(libraries(withEntropy(1))).toBe(libraries(withEntropy(2)));
    expect(libraries(withEntropy(1))).not.toBe(libraries(createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 1 }))));
    const other = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 1, entropy: [entropy[0], entropy[1], entropy[2], entropy[3] ^ 1] }));
    expect(libraries(other)).not.toBe(libraries(withEntropy(1)));
  });

  it('without entropy the seed still deals the same game', () => {
    const a = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 7 }));
    const b = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 7 }));
    expect(libraries(a)).toBe(libraries(b));
  });

  it('rngFromWords copies the words and never yields the all-zero state', () => {
    const words: [number, number, number, number] = [1, 2, 3, 0xffffffff];
    const r = rngFromWords(words);
    expect(r.s).toEqual([1, 2, 3, 0xffffffff]);
    r.s[0] = 9;
    expect(words[0]).toBe(1);
    expect(rngFromWords([0, 0, 0, 0]).s).not.toEqual([0, 0, 0, 0]);
  });
});
