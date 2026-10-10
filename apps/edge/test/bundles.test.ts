import { describe, expect, it } from 'vitest';
import { createGame } from '@mtg-runner/engine';
import { bundleCatalog, customArtPayload, deckLabels, labelsFromPicks, roomConfig } from '../src/bundles';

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

describe('customArtPayload (ADR-055)', () => {
  const deck = (over: Record<string, unknown>) =>
    ({
      name: 'Decklist colada',
      list: { cards: [] },
      defs: [],
      art: {},
      stats: { total: 0, distinct: 0, scripted: 0, unscripted: 0 },
      ...over,
    }) as never;

  it('is empty when nobody pasted a decklist', () => {
    expect(customArtPayload({})).toEqual({ art: {}, artBack: {}, printArt: {}, printArtBack: {} });
  });

  it('unites the art of every pasted deck, by oracle id and by printing', () => {
    const payload = customArtPayload({
      '0': deck({ art: { a: 'art-a' }, printArt: { 'p-a': 'print-a' } }),
      '2': deck({ art: { b: 'art-b' }, artBack: { b: 'back-b' }, printArtBack: { 'p-b': 'print-back-b' } }),
    });
    expect(payload.art).toEqual({ a: 'art-a', b: 'art-b' });
    expect(payload.artBack).toEqual({ b: 'back-b' });
    expect(payload.printArt).toEqual({ 'p-a': 'print-a' });
    expect(payload.printArtBack).toEqual({ 'p-b': 'print-back-b' });
  });
});
