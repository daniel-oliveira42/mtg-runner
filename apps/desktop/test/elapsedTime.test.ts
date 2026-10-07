import { describe, expect, it } from 'vitest';
import { formatElapsed, playerElapsed } from '../src/ui/elapsedTime';

describe('formatElapsed', () => {
  it('formats seconds, minutes and hours without wrapping at an hour', () => {
    expect(formatElapsed(1000, 1999)).toBe('00:00');
    expect(formatElapsed(1000, 62000)).toBe('01:01');
    expect(formatElapsed(1000, 3662000)).toBe('1:01:01');
    expect(formatElapsed(1000, 36001000)).toBe('10:00:00');
  });

  it('waits for a turn to start and clamps clock skew to zero', () => {
    expect(formatElapsed(null, 60000)).toBe('00:00');
    expect(formatElapsed(5000, 1000)).toBe('00:00');
  });
});

describe('playerElapsed', () => {
  const timing = {
    tableStartedAt: 1000, turnStartedAt: 10000, endedAt: null,
    turnSeat: 1 as const, playerElapsedMs: [60000, 30000],
  };

  it('only advances the active player and includes their current turn in the total', () => {
    expect(playerElapsed(timing, 0, 15000)).toEqual({ current: 0, total: 60000 });
    expect(playerElapsed(timing, 1, 15000)).toEqual({ current: 5000, total: 35000 });
    expect(playerElapsed(timing, 1, 18000)).toEqual({ current: 8000, total: 38000 });
  });

  it('freezes both readouts when the game ends', () => {
    expect(playerElapsed({ ...timing, endedAt: 17000 }, 1, 50000)).toEqual({ current: 7000, total: 37000 });
  });
});
