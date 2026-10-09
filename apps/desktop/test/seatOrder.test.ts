import { describe, expect, it } from 'vitest';
import { canUseTriptych, clockwiseOpponents, tableSeatLayout } from '../src/game/seatOrder';

describe('Triptych seat layout', () => {
  it.each([3, 4, 5, 8])('puts all opponents above the local player with %i seats', (count) => {
    for (let you = 0; you < count; you++) {
      const layout = tableSeatLayout(count, you, 'triptych');
      expect(canUseTriptych(count)).toBe(true);
      expect(layout.triptych).toBe(true);
      expect(layout.columns).toBe(count - 1);
      expect(layout.rows).toBe(2);
      expect(layout.seats).toEqual([...clockwiseOpponents(count, you), you]);
      expect(new Set(layout.seats).size).toBe(count);
    }
  });

  it('ignores the saved Triptych preference for two players', () => {
    expect(canUseTriptych(2)).toBe(false);
    for (let you = 0; you < 2; you++) {
      expect(tableSeatLayout(2, you, 'triptych')).toEqual(tableSeatLayout(2, you, 'colunas'));
      expect(tableSeatLayout(2, you, 'triptych').seats).toEqual([1 - you, you]);
    }
  });

  it('preserves the regular three-column and four-quadrant layouts', () => {
    expect(tableSeatLayout(3, 1, 'colunas')).toMatchObject({ triptych: false, columns: 3, rows: 1, seats: [1, 2, 0] });
    expect(tableSeatLayout(4, 2, 'colunas')).toMatchObject({ triptych: false, columns: 2, rows: 2, seats: [3, 0, 2, 1] });
  });
});
