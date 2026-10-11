/**
 * Bot-seat deck assignment once YOU picked one (the lobby, ADR-023-adjacent):
 * pure and seeded, so it's tested directly against small synthetic pools
 * instead of the committed example bundles (`assignBotDecks` doesn't care what
 * `T` is).
 */
import { describe, expect, it } from 'vitest';
import { fixtures, type OracleId, type Seat } from '@mtg-runner/engine';
import type { DeckBundle } from '../src/game/deck';
import { assignBotDecks, goldfishConfig, tableSetup } from '../src/game/setup';

const BOT_SEATS: Seat[] = [1, 2, 3];

describe('assignBotDecks', () => {
  it('gives every bot a distinct deck when enough remain', () => {
    const picks = assignBotDecks(42, ['A', 'B', 'C', 'D', 'E'], 0, BOT_SEATS);
    const decks = [...picks.values()];
    expect(new Set(decks).size).toBe(3);
  });

  it('repeats a deck only when fewer remain than there are bot seats', () => {
    const picks = assignBotDecks(42, ['A', 'B', 'C'], 0, BOT_SEATS);
    const decks = [...picks.values()];
    expect(decks).toHaveLength(3);
    expect(new Set(decks).size).toBe(2);
  });

  it('never hands a bot the deck YOU picked', () => {
    const picks = assignBotDecks(42, ['A', 'B', 'C', 'D', 'E'], 2, BOT_SEATS);
    expect([...picks.values()]).not.toContain('C');
  });

  it('is deterministic for a given seed', () => {
    const a = assignBotDecks(7, ['A', 'B', 'C', 'D', 'E'], 0, BOT_SEATS);
    const b = assignBotDecks(7, ['A', 'B', 'C', 'D', 'E'], 0, BOT_SEATS);
    expect([...a.entries()]).toEqual([...b.entries()]);
  });

  it('reshuffles when the seed changes', () => {
    const a = assignBotDecks(1, ['A', 'B', 'C', 'D', 'E'], 0, BOT_SEATS);
    const b = assignBotDecks(2, ['A', 'B', 'C', 'D', 'E'], 0, BOT_SEATS);
    expect([...a.entries()]).not.toEqual([...b.entries()]);
  });
});

describe('a workshop deck at the solo table', () => {
  const def = { ...fixtures.ALL_FIXTURES[0]!, oracleId: 'workshop-only' as OracleId };
  const custom: DeckBundle = {
    name: 'Meu deck',
    list: { cards: [{ oracleId: def.oracleId, count: 40 }] },
    defs: [def],
    art: {},
    stats: { total: 40, distinct: 1, scripted: 0, unscripted: 1 },
  };

  it('Goldfish plays the custom list and knows its definitions', () => {
    const config = goldfishConfig(5, custom);
    expect(config.players).toHaveLength(1);
    expect(config.players[0]!.deck).toBe(custom.list);
    expect(config.defs.some((d) => d.oracleId === 'workshop-only')).toBe(true);
    expect(config.format).toBe('commander');
  });

  it('bots still get decks from the box, none of them the custom one', () => {
    const setup = tableSetup(5, custom);
    expect(setup.labels[0]).toBe('Meu deck');
    expect(setup.config.players).toHaveLength(4);
    expect(setup.config.players.slice(1).every((p) => p.deck !== custom.list)).toBe(true);
    expect(setup.config.defs.some((d) => d.oracleId === 'workshop-only')).toBe(true);
  });
});
