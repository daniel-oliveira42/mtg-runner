import { describe, expect, it } from 'vitest';
import { clockwiseOpponents, tableSeatLayout } from '../src/game/seatOrder';

describe('opponent strips', () => {
  it.each([2, 3, 4, 5])('gives every opponent one strip, in turn order after you, with %i seats', (count) => {
    for (let you = 0; you < count; you++) {
      const layout = tableSeatLayout(count, you);
      expect(layout.opponents).toEqual(clockwiseOpponents(count, you));
      expect(layout.strips).toBe(count - 1);
      expect(layout.opponents).not.toContain(you);
      expect(new Set([...layout.opponents, you]).size).toBe(count);
    }
  });

  it('starts with the seat right after yours', () => {
    expect(tableSeatLayout(4, 2).opponents).toEqual([3, 0, 1]);
    expect(tableSeatLayout(2, 1).opponents).toEqual([0]);
  });
});
