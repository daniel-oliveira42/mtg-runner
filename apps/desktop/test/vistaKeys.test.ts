import { describe, expect, it } from 'vitest';
import { vistaForKey } from '../src/ui/vistaKeys';
import { countOffscreen, stripFrontFits } from '../src/ui/stripOverflow';

describe('vistaForKey', () => {
  it('1 is your field, 0 the table, 2–4 the opponents clockwise from you', () => {
    expect(vistaForKey('0', 4, 2)).toEqual({ kind: 'mesa' });
    expect(vistaForKey('1', 4, 2)).toEqual({ kind: 'you' });
    expect(['2', '3', '4'].map((k) => vistaForKey(k, 4, 2))).toEqual([
      { kind: 'focus', seat: 3 },
      { kind: 'focus', seat: 0 },
      { kind: 'focus', seat: 1 },
    ]);
  });

  it('a key past the opponents at the table, or any other key, is not a vista', () => {
    expect(vistaForKey('3', 2, 0)).toBeNull();
    expect(vistaForKey('2', 2, 0)).toEqual({ kind: 'focus', seat: 1 });
    expect(vistaForKey('5', 4, 0)).toBeNull();
    expect(vistaForKey('a', 4, 0)).toBeNull();
  });
});

describe('the excess rule of a strip', () => {
  // a strip's front line in 1280x600: ~400px wide, ~100px tall
  it('wraps to two lines before it gives up, then overflows', () => {
    expect(stripFrontFits(1, 400, 100)).toBe(true);
    expect(stripFrontFits(12, 400, 100)).toBe(true);
    expect(stripFrontFits(22, 400, 100)).toBe(true);
    expect(stripFrontFits(24, 400, 100)).toBe(false);
  });

  it('a short line holds fewer: below the floor on two lines it is one line or the overflow', () => {
    // too short for two lines of 30px cards: one line of 30px+ cards only
    expect(stripFrontFits(8, 400, 60)).toBe(true);
    expect(stripFrontFits(13, 400, 60)).toBe(false);
  });

  it('counts the cards more than half off the visible box', () => {
    const box = { left: 100, right: 300 };
    const cards = [
      { left: 60, right: 100 }, // scrolled off to the left
      { left: 90, right: 130 }, // mostly in
      { left: 270, right: 310 }, // mostly in
      { left: 285, right: 325 }, // mostly out
      { left: 330, right: 370 },
    ];
    expect(countOffscreen(box, cards)).toBe(3);
  });
});
