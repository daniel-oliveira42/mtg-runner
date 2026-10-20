import { describe, expect, it } from 'vitest';
import { tokenOracleId, type TokenSpec } from '@mtg-runner/engine';
import { EMPTY_FREE_TOKEN, freeTokenSpec, parseSubtypes, tokenDetail, tokenTitle } from '../src/ui/tokenForm';
import { pushRecent, RECENT_MAX } from '../src/game/recentTokens';
import { deckEmblemsFor, deckTokensFor, setRemoteDeckEmblems, setRemoteDeckTokens } from '../src/game/deckTokens';

const SPROUT: TokenSpec = { name: 'Sprout', colors: ['G'], types: ['Creature'], subtypes: ['Plant'], power: 0, toughness: 1, keywords: ['defender'] };

describe('free token form', () => {
  it('names the token after its subtypes when the name is empty', () => {
    expect(freeTokenSpec({ ...EMPTY_FREE_TOKEN, subtypes: 'human,  soldier', colors: ['W'] })).toEqual({
      name: 'Human Soldier',
      colors: ['W'],
      types: ['Creature'],
      subtypes: ['Human', 'Soldier'],
      keywords: [],
      power: 1,
      toughness: 1,
    });
  });

  it('keeps colors in WUBRG order and keywords in the form order', () => {
    const spec = freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'Bug', colors: ['G', 'B'], keywords: ['vigilance', 'flying'] })!;
    expect(spec.colors).toEqual(['B', 'G']);
    expect(spec.keywords).toEqual(['flying', 'vigilance']);
    // the same token as one made from a deck list, so they share art and stack
    expect(tokenOracleId(spec)).toBe(tokenOracleId({ ...spec, colors: ['G', 'B'] }));
  });

  it('cannot make a token without a name, or a creature without a whole P/T', () => {
    expect(freeTokenSpec(EMPTY_FREE_TOKEN)).toBeNull();
    expect(freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'X', power: '' })).toBeNull();
    expect(freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'X', toughness: '1.5' })).toBeNull();
    expect(freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'X', power: '0', toughness: '0' })).toMatchObject({ power: 0, toughness: 0 });
  });

  it('a name alone gives the subtypes, as printed tokens are named', () => {
    expect(freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'goblin' })).toMatchObject({ name: 'goblin', subtypes: ['Goblin'] });
    expect(freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'Bug', subtypes: 'Insect' })).toMatchObject({ name: 'Bug', subtypes: ['Insect'] });
  });

  it('a noncreature token has no P/T', () => {
    const spec = freeTokenSpec({ ...EMPTY_FREE_TOKEN, name: 'Map', kind: 'artifact', power: '' })!;
    expect(spec.types).toEqual(['Artifact']);
    expect(spec.subtypes).toEqual(['Map']);
    expect(spec).not.toHaveProperty('power');
  });

  it('reads subtypes split by commas or spaces', () => {
    expect(parseSubtypes(' elf ,warrior  ')).toEqual(['Elf', 'Warrior']);
    expect(parseSubtypes('')).toEqual([]);
  });

  it('labels a chip with name, P/T and what tells variants apart', () => {
    expect(tokenTitle(SPROUT)).toBe('Sprout 0/1');
    expect(tokenTitle({ name: 'Map', colors: [], types: ['Artifact'], subtypes: ['Map'], keywords: [] })).toBe('Map');
    expect(tokenDetail(SPROUT)).toBe('defensor');
    expect(tokenDetail({ name: 'Clue', colors: [], types: ['Artifact'], subtypes: ['Clue'], keywords: [] })).toBe('Artefato');
  });
});

describe('recent tokens', () => {
  it('puts the newest first and keeps one entry per token', () => {
    const bug: TokenSpec = { ...SPROUT, name: 'Bug' };
    let list = pushRecent([], SPROUT);
    list = pushRecent(list, bug);
    list = pushRecent(list, SPROUT);
    expect(list.map((t) => t.name)).toEqual(['Sprout', 'Bug']);
  });

  it('a different color is a different token', () => {
    expect(pushRecent([SPROUT], { ...SPROUT, colors: ['B'] })).toHaveLength(2);
  });

  it('holds at most RECENT_MAX', () => {
    let list: TokenSpec[] = [];
    for (let i = 0; i < RECENT_MAX + 3; i++) list = pushRecent(list, { ...SPROUT, name: `T${i}` });
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0]!.name).toBe(`T${RECENT_MAX + 2}`);
  });
});

describe('deck tokens', () => {
  it('offers solo and remote emblems only from the selected deck and seat', () => {
    const emblem = { name: 'Keeper Emblem', text: 'Remember.', artId: 'emblem:keeper:0' };
    expect(deckEmblemsFor({ mode: 'solo', yourDeckIndex: 0, customDeck: { emblems: [emblem] } as never })).toEqual([emblem]);
    const source = { mode: 'network' as const, url: 'wss://edge/rooms/emblem-test?seat=1&token=t', seat: 1 as const };
    setRemoteDeckEmblems(source.url, [emblem]);
    expect(deckEmblemsFor(source)).toEqual([emblem]);
    expect(deckEmblemsFor({ ...source, url: 'wss://edge/rooms/emblem-test?seat=0&token=other' })).toEqual([]);
  });
  it('a pasted solo deck offers its own tokens, once each', () => {
    const deck = { tokens: [SPROUT, SPROUT] } as never;
    expect(deckTokensFor({ mode: 'solo', yourDeckIndex: 0, customDeck: deck })).toEqual([SPROUT]);
  });

  it('online, what the room sent for this seat', () => {
    const source = { mode: 'network' as const, url: 'wss://edge/rooms/r1?seat=1&token=t', seat: 1 as const };
    expect(deckTokensFor(source)).toEqual([]);
    setRemoteDeckTokens(source.url, [SPROUT]);
    expect(deckTokensFor(source)).toEqual([SPROUT]);
    expect(deckTokensFor({ ...source, url: 'wss://edge/rooms/r2?seat=1&token=t' })).toEqual([]);
  });

  it('the training table offers the Bear the tutorial asks for', () => {
    expect(deckTokensFor({ mode: 'solo', yourDeckIndex: 0, training: true }).map((t) => t.name)).toEqual(['Bear']);
  });
});
