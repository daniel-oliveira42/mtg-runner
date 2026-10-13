export type Rect = { left: number; top: number; width: number; height: number };
export type GuidePosition = { left: number; top: number; side: 'left' | 'right' | 'above' | 'below' | 'dock' };
const EDGE = 10;
const GAP = 14;
const right = (r: Rect) => r.left + r.width;
const bottom = (r: Rect) => r.top + r.height;
export function overlaps(a: Rect, b: Rect): boolean {
  return a.left < right(b) + GAP && right(a) + GAP > b.left && a.top < bottom(b) + GAP && bottom(a) + GAP > b.top;
}
/** A concrete empty landing area is clearer than outlining every permanent. */
export function tutorialDropTarget(field: Rect, cards: Rect[]): Rect {
  const width = Math.min(140, field.width);
  const height = Math.min(90, field.height);
  const top = field.top + (field.height - height) / 2;
  const candidates = [right(field) - width, field.left + (field.width - width) / 2, field.left]
    .map(left => ({ left, top, width, height }));
  return candidates.find(r => cards.every(card => !overlaps(r, card))) ?? field;
}

/** Never clamp an anchored candidate across its target. Dock only when no side fits. */
export function tutorialPosition(target: Rect | null, size: { width: number; height: number }, viewport: { width: number; height: number }, obstacles: Rect[] = [], panels: Rect[] = []): GuidePosition {
  const w = Math.min(size.width, viewport.width - 2 * EDGE);
  const h = size.height;
  const clampX = (x: number) => Math.max(EDGE, Math.min(x, viewport.width - w - EDGE));
  const clampY = (y: number) => Math.max(EDGE, Math.min(y, viewport.height - h - EDGE));
  if (target) {
    const x = clampX(target.left + target.width / 2 - w / 2);
    const y = clampY(target.top + target.height / 2 - h / 2);
    const candidates: GuidePosition[] = [
      { left: right(target) + GAP, top: y, side: 'right' },
      { left: target.left - w - GAP, top: y, side: 'left' },
      { left: x, top: target.top - h - GAP, side: 'above' },
      { left: x, top: bottom(target) + GAP, side: 'below' },
      ...panels.flatMap((r): GuidePosition[] => [
        { left: right(r) + GAP, top: y, side: 'right' },
        { left: r.left - w - GAP, top: y, side: 'left' },
        { left: x, top: r.top - h - GAP, side: 'above' },
        { left: x, top: bottom(r) + GAP, side: 'below' },
      ]),
      ...obstacles.flatMap((r): GuidePosition[] => [
        { left: x, top: r.top - h - GAP, side: 'above' },
        { left: x, top: bottom(r) + GAP, side: 'below' },
        { left: right(r) + GAP, top: y, side: 'right' },
        { left: r.left - w - GAP, top: y, side: 'left' },
      ]),
    ];
    for (const blockers of [[target, ...obstacles, ...panels], [target, ...obstacles]]) {
      const fit = candidates.find(p => p.left >= EDGE && p.top >= EDGE && p.left + w <= viewport.width - EDGE && p.top + h <= viewport.height - EDGE && blockers.every(r => !overlaps({ ...p, width: w, height: h }, r)));
      if (fit) return fit;
    }
  }
  return { left: clampX((viewport.width - w) / 2), top: Math.max(EDGE, viewport.height - h - EDGE), side: 'dock' };
}
