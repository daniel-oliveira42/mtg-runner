import { describe, expect, it } from 'vitest';
import { applyHandOrder, reorderByPointer } from '../src/ui/handOrder';

describe('applyHandOrder', () => {
  it('keeps the engine order until the player has dragged', () => {
    expect(applyHandOrder([1, 2, 3], null)).toEqual([1, 2, 3]);
  });

  it('drops cards that left and appends a new draw on the right', () => {
    expect(applyHandOrder([2, 4, 9], [1, 2, 3, 4])).toEqual([2, 4, 9]);
  });
});

describe('reorderByPointer', () => {
  it('inserts before the first card whose center is past the pointer', () => {
    const centers = new Map<number, number>([
      [1, 10],
      [2, 30],
      [3, 50],
    ]);
    expect(reorderByPointer([1, 2, 3], 3, 20, (id) => centers.get(id))).toEqual([1, 3, 2]);
  });
});
