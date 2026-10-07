import { describe, expect, it } from 'vitest';
import type { ObjectView } from '@mtg-runner/engine';
import { matchesQuery, matchesType, typeBuckets } from '../src/ui/cardFilter';

const card = (name: string, types: string[], subtypes: string[] = []) => ({ name, types, subtypes }) as unknown as ObjectView;

const bear = card('Grizzly Bears', ['Creature'], ['Bear']);
const myr = card('Iron Myr', ['Artifact', 'Creature'], ['Myr']);
const bolt = card('Lightning Bolt', ['Instant']);
const forest = card('Forest', ['Land'], ['Forest']);
const battle = card('Invasion of Somewhere', ['Battle']);

describe('matchesQuery', () => {
  it('matches name, type and subtype, ignoring case and blanks', () => {
    expect(matchesQuery(bolt, '  BOLT ')).toBe(true);
    expect(matchesQuery(myr, 'artifact')).toBe(true);
    expect(matchesQuery(bear, 'bear')).toBe(true);
    expect(matchesQuery(forest, 'bolt')).toBe(false);
    expect(matchesQuery(forest, '')).toBe(true);
  });
});

describe('typeBuckets', () => {
  it('counts a multi-type card under each type, in a fixed order, skipping empty types', () => {
    expect(typeBuckets([bolt, myr, forest, bear, battle]).map((b) => [b.key, b.count])).toEqual([
      ['Creature', 2],
      ['Land', 1],
      ['Instant', 1],
      ['Artifact', 1],
      ['other', 1],
    ]);
  });

  it('filters by the chip picked', () => {
    expect([bear, myr, bolt].filter((c) => matchesType(c, 'Creature'))).toEqual([bear, myr]);
    expect([bear, battle].filter((c) => matchesType(c, 'other'))).toEqual([battle]);
    expect([bear, bolt].filter((c) => matchesType(c, null))).toEqual([bear, bolt]);
  });
});
