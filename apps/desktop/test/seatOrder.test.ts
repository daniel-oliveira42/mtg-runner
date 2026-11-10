import { describe, expect, it } from 'vitest';
import { classicSeatGrid, clockwiseOpponents, tableSeatLayout } from '../src/game/seatOrder';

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

describe('classic table', () => {
  it('keeps every seat the same size, you at the start of the last row', () => {
    expect(classicSeatGrid(2, 0)).toEqual({ columns: 1, rows: 2, seats: [1, 0] });
    expect(classicSeatGrid(3, 1)).toEqual({ columns: 3, rows: 1, seats: [1, 2, 0] });
    expect(classicSeatGrid(4, 2)).toEqual({ columns: 2, rows: 2, seats: [3, 0, 2, 1] });
  });

  it('lays out only the seats left once an eliminated one is hidden', () => {
    expect(classicSeatGrid(4, 2, new Set([0]))).toEqual({ columns: 3, rows: 1, seats: [2, 3, 1] });
    expect(classicSeatGrid(4, 0, new Set([1, 3]))).toEqual({ columns: 1, rows: 2, seats: [2, 0] });
    expect(classicSeatGrid(3, 0, new Set([1, 2]))).toEqual({ columns: 1, rows: 1, seats: [0] });
  });
});

describe('hidden strips', () => {
  it('drops a hidden seat from the strips', () => {
    expect(tableSeatLayout(4, 2, new Set([0])).opponents).toEqual([3, 1]);
  });
});
