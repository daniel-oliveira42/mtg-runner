/**
 * Bot-seat deck assignment once YOU picked one (the lobby, ADR-023-adjacent):
 * pure and seeded, so it's tested directly against small synthetic pools
 * instead of the committed example bundles (`assignBotDecks` doesn't care what
 * `T` is).
 */
import { describe, expect, it } from 'vitest';
import type { Seat } from '@mtg-runner/engine';
import { assignBotDecks } from '../src/game/setup';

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
