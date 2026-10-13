/**
 * What the coin carries instead of words: a face on heads (value 1), a crown
 * on tails (value 2). SVG paths in a 100×100 box, filled even-odd — the 3D atlas
 * (diceScene.ts) draws them through Path2D, the flat coin (D20Svg.tsx) inline.
 */
export const COIN_SYMBOLS: Record<1 | 2, string> = {
  // a round face: the rim, two eyes and a smile
  1: [circle(50, 50, 42), circle(50, 50, 33), circle(37, 40, 6), circle(63, 40, 6), 'M30 58Q50 82 70 58Q50 70 30 58Z'].join(''),
  // a three-pointed crown with a jewel on each point, on a band
  2: ['M14 72L10 36L32 54L50 26L68 54L90 36L86 72Z', 'M14 78H86V88H14Z', circle(10, 28, 6), circle(50, 17, 6), circle(90, 28, 6)].join(''),
};

function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
}
