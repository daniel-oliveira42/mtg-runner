/**
 * Pure hit-testing for Windows-style rubber-band selection: a screen-space
 * rect intersects a card's bounding box → that ObjectId is in the marquee set.
 */
import type { ObjectId } from '@mtg-runner/engine';

export type ScreenRect = { left: number; top: number; right: number; bottom: number };

export function normalizeRect(a: { x: number; y: number }, b: { x: number; y: number }): ScreenRect {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

export function rectsIntersect(a: ScreenRect, b: ScreenRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Cards whose boxes intersect `marquee`, keyed by data-object-id on the element. */
export function objectIdsInRect(container: ParentNode, marquee: ScreenRect): ObjectId[] {
  const out: ObjectId[] = [];
  for (const el of container.querySelectorAll('[data-object-id]')) {
    if (!(el instanceof Element)) continue;
    // Stack items are never batchable (Board.cardProps).
    if (el.closest('.stack, .stack-dock, .stack-panel')) continue;
    const id = Number(el.getAttribute('data-object-id'));
    if (!Number.isFinite(id) || out.includes(id)) continue;
    const r = el.getBoundingClientRect();
    if (rectsIntersect(marquee, { left: r.left, top: r.top, right: r.right, bottom: r.bottom })) {
      out.push(id);
    }
  }
  return out;
}
