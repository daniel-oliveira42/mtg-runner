import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@mtg-runner/engine';
import { canLookLibrary, lookCount } from '../src/ui/manualLibrary';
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
