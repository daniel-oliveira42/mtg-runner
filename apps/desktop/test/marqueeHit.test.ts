import { describe, expect, it } from 'vitest';
import { normalizeRect, rectsIntersect } from '../src/ui/marqueeHit';
import { isEmptyBoardTarget } from '../src/ui/useMarqueeSelect';

describe('normalizeRect', () => {
  it('orders corners regardless of drag direction', () => {
    expect(normalizeRect({ x: 10, y: 20 }, { x: 5, y: 8 })).toEqual({
      left: 5,
      top: 8,
      right: 10,
      bottom: 20,
    });
  });
});

describe('rectsIntersect', () => {
  it('detects overlap and separation', () => {
    expect(rectsIntersect({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 5, right: 15, bottom: 15 })).toBe(
      true,
    );
    expect(rectsIntersect({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 })).toBe(
      false,
    );
  });
});

describe('where a marquee starts', () => {
  // an element nested in the given ancestors (innermost first), each a selector it matches
  const at = (...ancestors: string[]) =>
    ({ closest: (selectors: string) => (selectors.split(',').some((s) => ancestors.includes(s.trim())) ? {} : null) }) as unknown as EventTarget;

  it('only on empty table, never on a card, a hand, a player bar or a control', () => {
    expect(isEmptyBoardTarget(at('.zone--field', '.seat', '.table__body'))).toBe(true);
    expect(isEmptyBoardTarget(at('.seats', '.table__body'))).toBe(true);
    expect(isEmptyBoardTarget(at('[data-object-id]', '.zone--field', '.table__body'))).toBe(false);
    expect(isEmptyBoardTarget(at('.zone--hand', '.seat', '.table__body'))).toBe(false);
    expect(isEmptyBoardTarget(at('.playerbar', '.seat', '.table__body'))).toBe(false);
    expect(isEmptyBoardTarget(at('button', '.playerbar', '.table__body'))).toBe(false);
    expect(isEmptyBoardTarget(at('.batch-dock', '.table__body'))).toBe(false);
    expect(isEmptyBoardTarget(at('.topbar'))).toBe(false);
    expect(isEmptyBoardTarget(null)).toBe(false);
  });
});
