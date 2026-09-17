import { describe, expect, it } from 'vitest';
import { bundleCatalog, deckLabels, labelsFromPicks, roomConfig } from '../src/bundles';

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
