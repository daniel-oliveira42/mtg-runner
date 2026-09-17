/**
 * Pure geometry / gesture helpers for declaring blockers on the board.
 * The engine still decides legality (`canBlock`); this only maps a pointer
 * gesture onto "assign / unassign / arm" so the overlay and the tests share
 * one reading of the interaction.
 */
import type { ObjectId } from '@mtg-runner/engine';

export type Point = { x: number; y: number };

/** First combatant in the stack wins — lands often overlap a field in a short viewport. */
export function pickObjectId(found: ObjectId[], prefer: ReadonlySet<ObjectId>): ObjectId | null {
  return found.find((id) => prefer.has(id)) ?? found[0] ?? null;
}

export function isLegalBlock(canBlock: Map<ObjectId, ObjectId[]>, blocker: ObjectId, attacker: ObjectId): boolean {
  return canBlock.get(blocker)?.includes(attacker) ?? false;
}

export type BlockGesture =
  | { kind: 'assign'; blocker: ObjectId; attacker: ObjectId }
  | { kind: 'unassign'; blocker: ObjectId }
  | { kind: 'arm'; blocker: ObjectId }
  | { kind: 'unarm' }
  | { kind: 'noop' };

export function resolveBlockGesture(input: {
  start: ObjectId;
  over: ObjectId | null;
  dragged: boolean;
  armed: ObjectId | null;
  assignments: Map<ObjectId, ObjectId>;
  canBlock: Map<ObjectId, ObjectId[]>;
  attackers: Set<ObjectId>;
}): BlockGesture {
  const { start, over, dragged, armed, assignments, canBlock, attackers } = input;
  const isBlocker = canBlock.has(start);
  const isAttacker = attackers.has(start);

  if (isAttacker && !dragged) {
    if (armed !== null && isLegalBlock(canBlock, armed, start)) {
      return { kind: 'assign', blocker: armed, attacker: start };
    }
    return { kind: 'noop' };
  }

  if (!isBlocker) return { kind: 'noop' };

  if (over !== null && over !== start && isLegalBlock(canBlock, start, over)) {
    return { kind: 'assign', blocker: start, attacker: over };
  }

  if (dragged) {
    if (over === null || over === start) {
      if (assignments.has(start)) return { kind: 'unassign', blocker: start };
      return { kind: 'unarm' };
    }
    return { kind: 'noop' };
  }

  if (assignments.has(start)) return { kind: 'unassign', blocker: start };
  if (armed === start) return { kind: 'unarm' };
  return { kind: 'arm', blocker: start };
}

/** Spread several arrows that share an attacker so they don't sit on top of each other. */
export function fanOffset(count: number, index: number, spread = 16): number {
  if (count <= 1) return 0;
  return (index - (count - 1) / 2) * spread;
}

/**
 * Pixel gap between adjacent fanned arrows on the same target, scaled to the
 * target's own width — a fan across a wide seat bar spreads further than one
 * across a narrow card/planeswalker, and neither overflows its target.
 * Feed the result into `fanOffset`'s `spread` param.
 */
export function fanSpreadFor(
  width: number,
  count: number,
  opts: { fraction?: number; min?: number; max?: number } = {},
): number {
  if (count <= 1) return 0;
  const { fraction = 0.55, min = 12, max = 64 } = opts;
  const spread = (width * fraction) / (count - 1);
  return Math.min(max, Math.max(min, spread));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export type ControlPoints = { c1: Point; c2: Point };

/**
 * Control points for the from→to cubic. Both endpoint tangents are vertical
 * by construction — arrows always leave/enter perpendicular to a card or bar
 * edge, regardless of how far apart from.x and to.x are (fanning, off-center
 * attackers). Shared so the arrowhead can be derived from the same tangent.
 */
export function curveControlPoints(from: Point, to: Point): ControlPoints {
  const curve = Math.max(36, Math.abs(to.y - from.y) * 0.45);
  const up = to.y < from.y;
  const c1y = from.y + (up ? -curve : curve);
  const c2y = to.y + (up ? curve : -curve);
  return { c1: { x: from.x, y: c1y }, c2: { x: to.x, y: c2y } };
}

export function cubicArrowPath(from: Point, to: Point): string {
  const { c1, c2 } = curveControlPoints(from, to);
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
}

/** Triangle at `tip`, oriented along `dir` → `tip` — pass the curve's near
 *  control point (not the far raw endpoint) so the head matches the curve's
 *  actual approach direction. */
export function arrowheadPoints(tip: Point, dir: Point, size = 11): string {
  const dx = tip.x - dir.x;
  const dy = tip.y - dir.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip.x - ux * size;
  const by = tip.y - uy * size;
  const px = -uy * size * 0.55;
  const py = ux * size * 0.55;
  return `${tip.x},${tip.y} ${bx + px},${by + py} ${bx - px},${by - py}`;
}

/** One curve + matching head, guaranteed consistent (avoids passing the
 *  wrong point to `arrowheadPoints` and getting a crooked tip). */
export function arrowShot(from: Point, to: Point, size = 11): { d: string; head: string } {
  const { c1, c2 } = curveControlPoints(from, to);
  const d = `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
  return { d, head: arrowheadPoints(to, c2, size) };
}
