import { describe, expect, it } from 'vitest';
import type { DecisionRequest, PendingSummary, Seat } from '@mtg-runner/engine';
import { ownStartingRollSeat } from '../src/ui/FirstPlayerPanel';

const full = (seat: Seat): DecisionRequest => ({
  id: 10 + seat,
  seat,
  kind: 'startingRoll',
  round: 1,
  sides: 20,
});

const summary = (seat: Seat): PendingSummary => ({
  id: 10 + seat,
  seat,
  kind: 'startingRoll',
});

describe('ownStartingRollSeat', () => {
  it('returns your seat only for your own full startingRoll pending', () => {
    expect(ownStartingRollSeat(full(1), 1)).toBe(1);
  });

  it('ignores another seat\'s summary after you already rolled (or are out of a tie)', () => {
    expect(ownStartingRollSeat(summary(2), 1)).toBeNull();
    expect(ownStartingRollSeat(full(2), 1)).toBeNull();
  });

  it('ignores null / non-roll pending', () => {
    expect(ownStartingRollSeat(null, 0)).toBeNull();
    expect(ownStartingRollSeat({ id: 1, seat: 0, kind: 'mulligan', mulligans: 0, canMulligan: true }, 0)).toBeNull();
  });
});
