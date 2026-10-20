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

/** Position of one arrow inside a fan of `count` arrows sharing a target. */
export type FanSlot = { count: number; index: number };

/**
 * Unit normal of the from→to shot, flipped so it always points up the screen
 * (or left, for a vertical shot). Every arrow bows toward this side, so a fan
 * of arrows bends the same way instead of mirroring each other.
 */
export function shotNormal(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (ny > 1e-6 || (Math.abs(ny) <= 1e-6 && nx > 0)) {
    nx = -nx;
    ny = -ny;
  }
  return { x: nx, y: ny };
}

/** Slot offset from the middle of the fan: -0.5 / +0.5 for two arrows, 0 for one. */
function slotOffset(fan?: FanSlot): number {
  if (!fan || fan.count <= 1) return 0;
  return fan.index - (fan.count - 1) / 2;
}

/**
 * Control points for the from→to cubic. The tangents follow the shot itself
 * (c1 a third of the way out along the chord, c2 a third of the way back),
 * pushed sideways by a bow proportional to the shot's length — so a sideways
 * attack across the 2x2 is a clean arc instead of the S/loop that vertical
 * tangents fold it into. Inside a fan, each slot bows a little more toward
 * the normal than the previous one, so arrows converging on one target stay
 * apart until the shared end. The bow stays under the chord's own reach,
 * which keeps the arrival direction (to − c2) within ~45° of the shot.
 */
export function curveControlPoints(from: Point, to: Point, fan?: FanSlot): ControlPoints {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const n = shotNormal(from, to);
  const bow = clamp(len * (0.13 + 0.07 * slotOffset(fan)), -len * 0.25, len * 0.25);
  return {
    c1: { x: from.x + dx * 0.3 + n.x * bow, y: from.y + dy * 0.3 + n.y * bow },
    c2: { x: to.x - dx * 0.3 + n.x * bow, y: to.y - dy * 0.3 + n.y * bow },
  };
}

/**
 * Where one arrow of a fan lands: the shared target point slid along the
 * shot's normal, not just along x — for a sideways shot an x offset would
 * slide the tips along the line of travel and stack them on top of each
 * other. `spread` is the gap between neighbours (see `fanSpreadFor`).
 */
export function fanEnd(from: Point, to: Point, fan: FanSlot, spread: number): Point {
  const off = fanOffset(fan.count, fan.index, spread);
  if (off === 0) return to;
  const n = shotNormal(from, to);
  return { x: to.x + n.x * off, y: to.y + n.y * off };
}

/**
 * Fan slot for each origin aimed at one target, ordered by where the origin
 * sits across the shot — so the slot order matches the origins' own order
 * and neighbouring arrows never have to cross to reach their tips. Origins
 * lined up along the shot (two blockers side by side, firing sideways) are
 * told apart by distance: the one further back takes the outer slot, so its
 * deeper bow arcs over its neighbour instead of cutting through it.
 */
export function fanSlots(froms: Point[], to: Point): FanSlot[] {
  if (froms.length === 0) return [];
  const mean = {
    x: froms.reduce((a, p) => a + p.x, 0) / froms.length,
    y: froms.reduce((a, p) => a + p.y, 0) / froms.length,
  };
  const n = shotNormal(mean, to);
  const across = froms.map((p, i) => ({
    i,
    v: (p.x - mean.x) * n.x + (p.y - mean.y) * n.y + 0.35 * Math.hypot(to.x - p.x, to.y - p.y),
  }));
  across.sort((a, b) => a.v - b.v || a.i - b.i);
  const slots: FanSlot[] = new Array(froms.length);
  across.forEach(({ i }, rank) => {
    slots[i] = { count: froms.length, index: rank };
  });
  return slots;
}

export type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The part of `box` inside `clip` — a card cut off by its seat's scroll. A box
 * wholly outside collapses onto the nearest edge of `clip`, so an arrow from a
 * card scrolled out of sight leaves from the edge of the field it hides behind.
 */
export function clipBox(box: Box, clip: Box): Box {
  return {
    left: clamp(box.left, clip.left, clip.right),
    top: clamp(box.top, clip.top, clip.bottom),
    right: clamp(box.right, clip.left, clip.right),
    bottom: clamp(box.bottom, clip.top, clip.bottom),
  };
}

/**
 * The point where a ray from the box's centre toward `toward` leaves the box —
 * so an arrow leaves a card by the side that faces its target and lands on
 * the target's side that faces the shooter, instead of always top-to-bottom,
 * which on a sideways shot drags the curve across the target card itself.
 */
export function edgeToward(box: Box, toward: Point): Point {
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  const hw = (box.right - box.left) / 2;
  const hh = (box.bottom - box.top) / 2;
  if (dx === 0 && dy === 0) return { x: cx, y: box.top };
  const t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}

/**
 * Where an arrow leaves the card it is fired from: the top or bottom edge
 * (whichever faces the target), slid toward the target's side, so cards
 * sitting side by side in one row each fire over their neighbour instead of
 * through it. Only a nearly level shot leaves by the side.
 */
export function exitToward(box: Box, toward: Point): Point {
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  // flatter than ~10°: there is no top or bottom to leave by. Also catches a
  // target sitting on the centre — a card and its target both scrolled out
  // collapse onto the same point of the seat's edge.
  if (Math.abs(dy) <= 0.18 * Math.abs(dx)) return edgeToward(box, toward);
  const hh = (box.bottom - box.top) / 2;
  return { x: clamp(cx + dx * (hh / Math.abs(dy)), box.left, box.right), y: dy < 0 ? box.top : box.bottom };
}

export function cubicArrowPath(from: Point, to: Point, fan?: FanSlot): string {
  const { c1, c2 } = curveControlPoints(from, to, fan);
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
export function arrowShot(from: Point, to: Point, size = 11, fan?: FanSlot): { d: string; head: string } {
  const { c1, c2 } = curveControlPoints(from, to, fan);
  const d = `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
  return { d, head: arrowheadPoints(to, c2, size) };
}
