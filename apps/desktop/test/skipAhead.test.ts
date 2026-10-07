import { describe, expect, it } from 'vitest';
import { DEFAULT_YIELD, canArmPassTurn, type YieldPolicy } from '../src/game/autoPass';
import { applySkipAheadStatus, yieldPreferences } from '../src/game/skipAhead';

const armed: YieldPolicy = { ...DEFAULT_YIELD, skipAhead: { mode: 'endOfTurn', id: 'current', fromTurn: 1, decisionId: 3 } };

describe('skip-ahead client synchronization', () => {
  it('accepts completion without echoing options, retaining the host’s forced stop', () => {
    expect(applySkipAheadStatus(armed, 0, { type: 'skipAheadStatus', seat: 0, id: 'current', mode: null, holdOnce: true }))
      .toEqual({ ...armed, skipAhead: undefined, holdOnce: true });
  });
  it('ignores old completions, other seats and active acknowledgements', () => {
    for (const status of [
      { seat: 0, id: 'old', mode: null },
      { seat: 1, id: 'current', mode: null },
      { seat: 0, id: 'current', mode: 'endOfTurn' as const },
    ]) expect(applySkipAheadStatus(armed, 0, { type: 'skipAheadStatus', ...status, holdOnce: true })).toBe(armed);
  });
  it('stores only persistent preferences and clears commands on a new game', () => {
    expect(yieldPreferences({ ...armed, passTurn: true, passTurnFrom: 7, holdOnce: true, fullControl: true }))
      .toEqual({ ...DEFAULT_YIELD, fullControl: true, passTurnFrom: undefined, skipAhead: undefined });
  });
  it('requires visible player priority; animation-only, opponent and mandatory windows cannot arm', () => {
    expect(canArmPassTurn(null, 0)).toBe(false);
    expect(canArmPassTurn({ seat: 1, kind: 'priority' }, 0)).toBe(false);
    expect(canArmPassTurn({ seat: 0, kind: 'discard' }, 0)).toBe(false);
    expect(canArmPassTurn({ seat: 0, kind: 'priority' }, 0)).toBe(true);
  });
});
