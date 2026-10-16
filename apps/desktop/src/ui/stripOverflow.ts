/**
 * The excess rule of an opponent's strip (polimento §4.1, 1.1 rule 3): the
 * front line wraps to a second line before it shrinks the cards past the
 * floor; past that it scrolls sideways and a "+N" chip counts what is off
 * screen and opens the focus on that seat. Nothing is cut without a sign.
 */

/** smallest card on a strip, and the gap between cards (styles.css, `.strip__front`) */
export const STRIP_CARD_MIN = 30;
export const STRIP_GAP = 4;

/**
 * Do `n` cards fit the front line, on one line or two, no smaller than the
 * floor? Mirrors the card size in styles.css (`.seat--strip .strip__front
 * .card`): the bigger of "all on one line" and "half on each of two".
 * `width`/`height` are the line's content box.
 */
export function stripFrontFits(n: number, width: number, height: number): boolean {
  if (n <= 1 || width <= 0 || height <= 0) return true;
  const w1 = Math.min((height - 4) / 1.4, (width - (n - 1) * STRIP_GAP) / n);
  const half = Math.ceil(n / 2);
  const w2 = Math.min((height - STRIP_GAP - 4) / 2.8, (width - (half - 1) * STRIP_GAP) / half);
  return Math.max(w1, w2) >= STRIP_CARD_MIN;
}

export interface Span {
  left: number;
  right: number;
}

/** How many items are off the line's visible box: more than half of the card scrolled out counts. */
export function countOffscreen(box: Span, items: readonly Span[]): number {
  return items.filter((r) => {
    const mid = (r.left + r.right) / 2;
    return mid < box.left || mid > box.right;
  }).length;
}
