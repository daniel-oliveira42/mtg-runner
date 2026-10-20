import { describe, expect, it } from 'vitest';
import { apply, createGame, fixtures, type GameState } from '@mtg-runner/engine';
import { bundleCatalog, deckLabels, labelsFromPicks, roomConfig, seatArtPayload, seatDeckCounters, seatDeckEmblems, seatDeckTokens, visibleCardIds } from '../src/bundles';

describe('edge roomConfig', () => {
  it('builds a commander config for N dense seats', () => {
    const cfg = roomConfig(42, 4, []);
    expect(cfg.format).toBe('commander');
    expect(cfg.players).toHaveLength(4);
    expect(cfg.defs.length).toBeGreaterThan(100);
    expect(deckLabels(42)).toHaveLength(4);
    expect(roomConfig(7, 2, [1]).players).toHaveLength(2);
  });

  it('marks bot seats as manualAllowed false', () => {
    const cfg = roomConfig(7, 4, [2, 3]);
    expect(cfg.players[2]?.manualAllowed).toBe(false);
    expect(cfg.players[0]?.manualAllowed).not.toBe(false);
  });

  it('honours human deck picks and leaves the catalog for the picker', () => {
    const catalog = bundleCatalog();
    expect(catalog.length).toBe(7);
    const cfg = roomConfig(1, 4, [2, 3], { '0': 0, '1': 1 });
    expect(cfg.players[0]?.deck).not.toEqual(cfg.players[1]?.deck);
    expect(cfg.players[0]?.name).toBe(catalog[0]!.name);
    expect(cfg.players[1]?.name).toBe(catalog[1]!.name);
    expect(cfg.players[2]?.name).toMatch(/^LinearBot /);
    expect(labelsFromPicks({ '0': 0, '1': 1 })).toEqual([
      catalog[0]!.name,
      catalog[1]!.name,
      '—',
      '—',
    ]);
  });

  it('fills missing human picks from leftover bundles', () => {
    expect(roomConfig(99, 4, [], { '0': 2 }).players).toHaveLength(4);
    expect(roomConfig(99, 3, [2], {}).players).toHaveLength(3);
  });

  it('passes the first-player rule through, and defaults to seat 0 when omitted (ADR-051)', () => {
    expect(roomConfig(7, 4, []).startingPlayer).toBeUndefined();
    expect(roomConfig(7, 4, [], {}, {}, 'd20').startingPlayer).toBe('d20');
    expect(roomConfig(7, 4, [], {}, {}, 'random').startingPlayer).toBe('random');
  });

  it('carries the table-mode pick from the lobby into the GameConfig, and the default stays scripted', () => {
    expect(roomConfig(7, 4, []).play).toBeUndefined();
    expect(roomConfig(7, 4, [], {}, {}, undefined, 'scripted').play).toBeUndefined();
    const table = roomConfig(7, 3, [], {}, {}, 'd20', 'table');
    expect(table.play).toBe('table');
    expect(table.startingPlayer).toBe('d20');
    expect(table.players.every((p) => p.manualAllowed !== false)).toBe(true);
    expect(() => createGame(table)).not.toThrow();
  });

  it('a bot seat never goes with table mode', () => {
    expect(() => roomConfig(7, 4, [3], {}, {}, undefined, 'table')).toThrow(/no bots/);
  });

  it('a pasted decklist (ADR-054) wins over a catalog pick for the same seat', () => {
    const custom = {
      name: 'Decklist colada',
      list: { cards: [{ oracleId: 'custom-card', count: 1 }] },
      defs: [{ oracleId: 'custom-card', name: 'Custom Card', faces: [{ name: 'Custom Card', types: ['Artifact'], subtypes: [], supertypes: [], typeLine: 'Artifact' }] }],
      art: {},
      stats: { total: 1, distinct: 1, scripted: 0, unscripted: 1 },
    } as never;
    const cfg = roomConfig(1, 4, [2, 3], { '0': 0 }, { '0': custom });
    expect(cfg.players[0]?.name).toBe('Decklist colada');
    expect(cfg.players[0]?.deck).toEqual(custom.list);
    expect(cfg.defs.some((d) => d.oracleId === 'custom-card')).toBe(true);
    expect(labelsFromPicks({ '0': 0 }, { '0': custom })[0]).toBe('Decklist colada');
  });
});

describe('seatArtPayload (ADR-055): a seat gets the art of what it sees', () => {
  const deck = (over: Record<string, unknown>) =>
    ({
      name: 'Decklist colada',
      list: { cards: [] },
      defs: [],
      art: {},
      stats: { total: 0, distinct: 0, scripted: 0, unscripted: 0 },
      ...over,
    }) as never;
  const decks = {
    '0': deck({ art: { a: 'art-a', a2: 'art-a2' }, printArt: { 'p-a': 'print-a' } }),
    '2': deck({ art: { b: 'art-b', b2: 'art-b2' }, artBack: { b: 'back-b' }, printArtBack: { 'p-b': 'print-back-b' } }),
  };

  it('is empty when nobody pasted a decklist', () => {
    expect(seatArtPayload({}, 0, new Set())).toEqual({ art: {}, artBack: {}, printArt: {}, printArtBack: {} });
  });

  it('gives a seat its whole deck and nothing of a deck it has not seen', () => {
    const payload = seatArtPayload(decks, 0, new Set());
    expect(payload).toEqual({ art: { a: 'art-a', a2: 'art-a2' }, artBack: {}, printArt: { 'p-a': 'print-a' }, printArtBack: {} });
    expect(seatArtPayload(decks, 1, new Set())).toEqual({ art: {}, artBack: {}, printArt: {}, printArtBack: {} });
  });

  it('opens another deck card by card, by oracle id and by printing', () => {
    const payload = seatArtPayload(decks, 0, new Set(['b', 'p-b']));
    expect(payload.art).toEqual({ a: 'art-a', a2: 'art-a2', b: 'art-b' });
    expect(payload.artBack).toEqual({ b: 'back-b' });
    expect(payload.printArtBack).toEqual({ 'p-b': 'print-back-b' });
  });
});

describe('seatDeckTokens: the token window gets only your own deck', () => {
  const sprout = { name: 'Sprout', colors: ['G'], types: ['Creature'], subtypes: ['Plant'], power: 0, toughness: 1, keywords: [] };
  const pasted = { name: 'Decklist colada', list: { cards: [] }, defs: [], art: {}, tokens: [sprout], stats: { total: 0, distinct: 0, scripted: 0, unscripted: 0 } } as never;

  it("a pasted deck's tokens go to its seat only", () => {
    expect(seatDeckTokens({}, { '1': pasted }, 1)).toEqual([sprout]);
    expect(seatDeckTokens({}, { '1': pasted }, 0)).toEqual([]);
  });

  it('a catalog pick sends the shared bundle tokens; a pasted deck wins over a stale pick', () => {
    const fromCatalog = seatDeckTokens({ '0': 0 }, {}, 0);
    expect(fromCatalog.length).toBeGreaterThan(0);
    expect(seatDeckTokens({ '0': 0 }, { '0': pasted }, 0)).toEqual([sprout]);
    expect(seatDeckTokens({ '0': 99 }, {}, 0)).toEqual([]);
  });
});

describe('visibleCardIds', () => {
  const table = (): GameState => {
    let r = createGame({
      seed: 3,
      format: 'freeform',
      play: 'table',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'A', deck: fixtures.deck([[fixtures.TEST_BEAR, 40]]) },
        { name: 'B', deck: fixtures.deck([[fixtures.FOREST, 40]]) },
      ],
    });
    while (r.pending) r = apply(r.state, { type: 'decide', seat: r.pending.seat, decisionId: r.pending.id, choice: { kind: 'mulligan', keep: true } });
    return r.state;
  };

  it('keeps suggestions private but serves a created emblem and copied token art to everyone who sees them', () => {
    const emblem = { name: 'Keeper Emblem', text: 'Remember.', artId: 'emblem:keeper:0' };
    const pasted = { emblems: [emblem], art: { [emblem.artId]: 'https://cdn/emblem.jpg' } } as never;
    expect(seatDeckEmblems({}, { '1': pasted }, 1)).toEqual([emblem]);
    expect(seatDeckEmblems({}, { '1': pasted }, 0)).toEqual([]);
    expect(seatArtPayload({ '1': pasted }, 0, new Set()).art).toEqual({});
    let s = apply(table(), { type: 'manual.createEmblem', seat: 1, ...emblem }).state;
    expect(seatArtPayload({ '1': pasted }, 0, visibleCardIds(s, 0)).art[emblem.artId]).toBe('https://cdn/emblem.jpg');
    s = apply(s, { type: 'manual.createToken', seat: 1, token: { name: 'Coin', types: ['Artifact'], subtypes: ['Coin'], colors: [], keywords: [] } }).state;
    const original = s.battlefield.at(-1)!;
    const sourceId = s.cards[s.objects[original]!.cardId]!.oracleId;
    s = apply(s, { type: 'manual.copyToken', seat: 1, objectId: original }).state;
    expect(visibleCardIds(s, 0).has(sourceId)).toBe(true);
    expect(visibleCardIds(s, 0).has('token:coin')).toBe(true);
  });

  it('names the cards a seat sees and none of a hidden hand', () => {
    const s = table();
    expect(visibleCardIds(s, 0).has(fixtures.TEST_BEAR.oracleId)).toBe(true);
    expect(visibleCardIds(s, 0).has(fixtures.FOREST.oracleId)).toBe(false);
    const played = apply(s, { type: 'manual.moveCard', seat: 1, objectId: s.zones[1]!.hand[0]!, to: 'battlefield' }).state;
    expect(visibleCardIds(played, 0).has(fixtures.FOREST.oracleId)).toBe(true);
  });

  it('is empty without a game or for a seat that is not at it', () => {
    expect(visibleCardIds(null, 0).size).toBe(0);
    expect(visibleCardIds(table(), 3).size).toBe(0);
  });
});

describe('seatDeckCounters: "Outro marcador…" suggests only your own deck', () => {
  const face = { name: 'Glimmer Well', manaCost: '{2}', types: ['Artifact'], colors: [], oracleText: 'Put a glimmer counter on it. Remove a +1/+1 counter: Scry 1.' };
  const pasted = { name: 'Decklist colada', list: { cards: [] }, defs: [{ oracleId: 'x', name: 'Glimmer Well', layout: 'normal', faces: [face], colorIdentity: [] }], art: {}, stats: { total: 0, distinct: 0, scripted: 0, unscripted: 0 } } as never;

  it("reads a pasted deck's oracle text for its seat only", () => {
    expect(seatDeckCounters({}, { '1': pasted }, 1)).toEqual(['+1/+1', 'glimmer']);
    expect(seatDeckCounters({}, { '1': pasted }, 0)).toEqual([]);
  });

  it('a catalog pick reads the shared bundle; no pick, nothing', () => {
    expect(seatDeckCounters({ '0': 0 }, {}, 0).length).toBeGreaterThan(0);
    expect(seatDeckCounters({ '0': 99 }, {}, 0)).toEqual([]);
  });
});
