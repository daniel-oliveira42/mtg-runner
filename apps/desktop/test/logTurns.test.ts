import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@mtg-runner/engine';
import { eventSeat, logTurns } from '../src/ui/logTurns';

describe('logTurns', () => {
  it('groups lines by turn, with the pregame first', () => {
    const log: GameEvent[] = [
      { type: 'mulliganDecided', seat: 1, keep: true, mulligans: 0 },
      { type: 'turnBegan', turn: 1, active: 2 },
      { type: 'landPlayed', seat: 2, objectId: 5 },
      { type: 'turnBegan', turn: 2, active: 3 },
    ];
    expect(logTurns(log).map((t) => [t.turn, t.active, t.entries.map((e) => e.i)])).toEqual([
      [0, null, [0]],
      [1, 2, [1, 2]],
      [2, 3, [3]],
    ]);
  });

  it('starts at the first turn when there is no pregame', () => {
    expect(logTurns([{ type: 'turnBegan', turn: 4, active: 0 }]).map((t) => t.turn)).toEqual([4]);
    expect(logTurns([])).toEqual([]);
  });

  it('does not call the tail of a trimmed turn the pregame', () => {
    const log: GameEvent[] = [
      { type: 'landPlayed', seat: 1, objectId: 5 },
      { type: 'turnBegan', turn: 7, active: 2 },
    ];
    expect(logTurns(log).map((t) => t.turn)).toEqual([null, 7]);
  });
});

describe('eventSeat', () => {
  it('reads seat, controller or winner, and null for table-wide events', () => {
    expect(eventSeat({ type: 'landPlayed', seat: 3, objectId: 1 })).toBe(3);
    expect(eventSeat({ type: 'spellResolved', stackId: 1, name: 'x', controller: 2 })).toBe(2);
    expect(eventSeat({ type: 'gameEnded', winner: 1 })).toBe(1);
    expect(eventSeat({ type: 'combatEnded' })).toBe(null);
    expect(eventSeat({ type: 'spellFizzled', stackId: 1, name: 'x' })).toBe(null);
  });
});
