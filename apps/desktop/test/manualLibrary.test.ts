import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@mtg-runner/engine';
import { canLookLibrary, canLookOtherLibrary, lookCount, othersLooking } from '../src/ui/manualLibrary';
import { initialLanes, moveTo, nudge, placements, reconcile } from '../src/ui/arrangeLanes';

const view = (extra: Partial<PlayerView> = {}) => ({
  turn: { number: 1 }, players: [{ manualAllowed: true, lost: false }], pending: null, over: null, ...extra,
}) as PlayerView;

describe('manual library access', () => {
  it('offers the own-seat look only while connected, alive and allowed after pregame', () => {
    expect(canLookLibrary(view(), 0, true)).toBe(true);
    expect(canLookLibrary(view(), 1, true)).toBe(false);
    expect(canLookLibrary(view(), 0, false)).toBe(false);
    expect(canLookLibrary(view({ turn: { number: 0 } as PlayerView['turn'] }), 0, true)).toBe(false);
    expect(canLookLibrary(view({ over: {} as NonNullable<PlayerView['over']> }), 0, true)).toBe(false);
    for (const player of [{ manualAllowed: false, lost: false }, { manualAllowed: true, lost: true }]) {
      expect(canLookLibrary(view({ players: [player] as PlayerView['players'] }), 0, true)).toBe(false);
    }
  });

  it.each(['targets', 'payment', 'chooseX', 'chooseModes', 'librarySearch', 'arrangeTop'])('disables a look during %s', (kind: string) => {
    expect(canLookLibrary(view({ pending: { kind } as PlayerView['pending'] }), 0, true)).toBe(false);
  });

  it('at the table only your own library session blocks a look; the others show as lookers', () => {
    const table = (seat: number, waiting: number[]) => view({
      play: 'table',
      players: [{ manualAllowed: true, lost: false }, { manualAllowed: true, lost: false }] as PlayerView['players'],
      pending: { kind: 'librarySearch', seat } as PlayerView['pending'],
      waiting,
      libraryLooks: waiting.map((s) => ({ seat: s, player: s })),
    });
    expect(canLookLibrary(table(1, [1]), 0, true)).toBe(true);
    expect(canLookLibrary(table(0, [0, 1]), 0, true)).toBe(false);
    expect(othersLooking(table(1, [1]), 0)).toEqual([{ seat: 1, player: 1 }]);
    expect(othersLooking(table(0, [0, 1]), 0)).toEqual([{ seat: 1, player: 1 }]);
    // the scripted game still has one session at a time
    expect(canLookLibrary(view({ pending: { kind: 'librarySearch', seat: 1 } as PlayerView['pending'] }), 0, true)).toBe(false);
  });

  it("at the table another player's library opens to the same gate, while its owner is in the game", () => {
    const players = (lost: boolean) => [{ manualAllowed: true, lost: false }, { manualAllowed: true, lost }] as PlayerView['players'];
    const table = (extra: Partial<PlayerView> = {}) => view({ play: 'table', players: players(false), ...extra });
    expect(canLookOtherLibrary(table(), 0, 1, true)).toBe(true);
    expect(canLookOtherLibrary(table(), 0, 0, true)).toBe(false);
    expect(canLookOtherLibrary(table(), 0, 2, true)).toBe(false);
    expect(canLookOtherLibrary(table({ players: players(true) }), 0, 1, true)).toBe(false);
    expect(canLookOtherLibrary(table({ pending: { kind: 'arrangeTop', seat: 0 } as PlayerView['pending'] }), 0, 1, true)).toBe(false);
    expect(canLookOtherLibrary(view({ play: 'scripted', players: players(false) }), 0, 1, true)).toBe(false);
    // who looks at whose library: the owner of a looked-at library is told
    const looks = table({ libraryLooks: [{ seat: 0, player: 1 }, { seat: 1, player: 1 }] });
    expect(othersLooking(looks, 1)).toEqual([{ seat: 0, player: 1 }]);
    expect(othersLooking(looks, 0)).toEqual([{ seat: 1, player: 1 }]);
  });

  it('limits a count to integer positive available cards, or zero for an empty library', () => {
    expect(lookCount(3, 100)).toBe(3);
    expect(lookCount(200, 100)).toBe(100);
    expect(lookCount(3.9, 100)).toBe(3);
    expect(lookCount(NaN, 100)).toBe(1);
    expect(lookCount(-1, 100)).toBe(1);
    expect(lookCount(3, 0)).toBe(0);
  });

  it('retains library order across 100 cards, moves and a session refresh without losing edits', () => {
    const cards = Array.from({ length: 100 }, (_, i) => i + 1);
    const destinations = ['top', 'bottom', 'hand', 'battlefield', 'graveyard', 'exile'] as const;
    let lanes = initialLanes(cards, destinations);
    lanes = nudge(lanes, 2, -1);
    lanes = moveTo(lanes, 3, 'battlefield');
    lanes = moveTo(lanes, 4, 'bottom');
    lanes = reconcile(lanes, cards.slice(1), destinations);
    expect(lanes.top).toEqual([2, ...cards.slice(4)]);
    expect(lanes.battlefield).toEqual([3]);
    expect(lanes.bottom).toEqual([4]);
    expect(placements(lanes, destinations)).toHaveLength(99);
  });
});
