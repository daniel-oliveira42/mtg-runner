import { describe, expect, it } from 'vitest';
import {
  arrowheadPoints,
  arrowShot,
  clipBox,
  cubicArrowPath,
  curveControlPoints,
  edgeToward,
  exitToward,
  fanEnd,
  fanOffset,
  fanSlots,
  pickObjectId,
  resolveBlockGesture,
  type Point,
} from '../src/ui/blockAssign';

const canBlock = new Map<number, number[]>([
  [1, [10, 11]],
  [2, [10]],
]);
const attackers = new Set([10, 11]);
const none = new Map<number, number>();

describe('resolveBlockGesture', () => {
  it('arms a blocker on click', () => {
    expect(
      resolveBlockGesture({
        start: 1,
        over: 1,
        dragged: false,
        armed: null,
        assignments: none,
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'arm', blocker: 1 });
  });

  it('unarms a second click on the same blocker', () => {
    expect(
      resolveBlockGesture({
        start: 1,
        over: 1,
        dragged: false,
        armed: 1,
        assignments: none,
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'unarm' });
  });

  it('assigns when an armed blocker is clicked onto an attacker', () => {
    expect(
      resolveBlockGesture({
        start: 10,
        over: 10,
        dragged: false,
        armed: 1,
        assignments: none,
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'assign', blocker: 1, attacker: 10 });
  });

  it('assigns a drag from blocker onto a legal attacker', () => {
    expect(
      resolveBlockGesture({
        start: 1,
        over: 11,
        dragged: true,
        armed: null,
        assignments: none,
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'assign', blocker: 1, attacker: 11 });
  });

  it('does not assign an illegal drop', () => {
    expect(
      resolveBlockGesture({
        start: 2,
        over: 11,
        dragged: true,
        armed: null,
        assignments: none,
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'noop' });
  });

  it('unassigns when a blocking creature is dragged onto empty space', () => {
    expect(
      resolveBlockGesture({
        start: 1,
        over: null,
        dragged: true,
        armed: null,
        assignments: new Map([[1, 10]]),
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'unassign', blocker: 1 });
  });

  it('unassigns a click on an already-assigned blocker', () => {
    expect(
      resolveBlockGesture({
        start: 1,
        over: 1,
        dragged: false,
        armed: null,
        assignments: new Map([[1, 10]]),
        canBlock,
        attackers,
      }),
    ).toEqual({ kind: 'unassign', blocker: 1 });
  });
});

describe('arrow geometry', () => {
  it('fans multiple arrows off a shared attacker', () => {
    expect(fanOffset(1, 0)).toBe(0);
    expect(fanOffset(2, 0)).toBe(-8);
    expect(fanOffset(2, 1)).toBe(8);
  });

  it('draws a cubic from the blocker up to the attacker', () => {
    const d = cubicArrowPath({ x: 10, y: 200 }, { x: 40, y: 20 });
    expect(d.startsWith('M 10 200')).toBe(true);
    expect(d).toContain('C');
    expect(d.endsWith('40 20')).toBe(true);
  });

  it('points the head at the tip', () => {
    const pts = arrowheadPoints({ x: 0, y: 0 }, { x: 0, y: 10 });
    expect(pts.startsWith('0,0')).toBe(true);
  });
});

/** Point on the from→to cubic at t, using the same control points every arrow draws with. */
function sample(from: Point, to: Point, t: number, fan?: { count: number; index: number }): Point {
  const { c1, c2 } = curveControlPoints(from, to, fan);
  const u = 1 - t;
  return {
    x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
    y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y,
  };
}

function polyline(from: Point, to: Point, fan?: { count: number; index: number }, n = 64): Point[] {
  return Array.from({ length: n + 1 }, (_, i) => sample(from, to, i / n, fan));
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// The 2x2 table: an attacker in the bottom-left quadrant hitting the seat to its right is a
// mostly-horizontal shot; vertical-only tangents fold that cubic into an S.
describe('arrow curve follows the shot', () => {
  const shots: [string, Point, Point][] = [
    ['sideways', { x: 120, y: 520 }, { x: 760, y: 470 }],
    ['sideways, leftward', { x: 760, y: 470 }, { x: 120, y: 520 }],
    ['diagonal', { x: 120, y: 620 }, { x: 700, y: 140 }],
    ['vertical', { x: 300, y: 600 }, { x: 320, y: 120 }],
  ];

  for (const [name, from, to] of shots) {
    it(`progresses monotonically along the chord (${name})`, () => {
      const chord = { x: to.x - from.x, y: to.y - from.y };
      const along = (p: Point) => (p.x - from.x) * chord.x + (p.y - from.y) * chord.y;
      const pts = polyline(from, to);
      for (let i = 1; i < pts.length; i++) expect(along(pts[i]!)).toBeGreaterThanOrEqual(along(pts[i - 1]!));
    });

    it(`arrives along the shot (${name})`, () => {
      const { c2 } = curveControlPoints(from, to);
      const end = { x: to.x - c2.x, y: to.y - c2.y };
      const chord = { x: to.x - from.x, y: to.y - from.y };
      const cos = (end.x * chord.x + end.y * chord.y) / (Math.hypot(end.x, end.y) * Math.hypot(chord.x, chord.y));
      expect(cos).toBeGreaterThan(0.5);
    });

    it(`bends to one side of the shot, never an S (${name})`, () => {
      const cross = (p: Point) => (to.x - from.x) * (p.y - from.y) - (to.y - from.y) * (p.x - from.x);
      const sides = new Set(polyline(from, to).slice(1, -1).map((p) => Math.sign(Math.round(cross(p)))));
      sides.delete(0);
      expect(sides.size).toBeLessThanOrEqual(1);
    });
  }

  // Two of your creatures side by side in one row, both blocking an attacker in the quadrant to the right.
  it('keeps two fanned arrows into one attacker apart until the shared end', () => {
    const target = { x: 640, y: 380 };
    const froms = [
      { x: 120, y: 400 },
      { x: 200, y: 400 },
    ];
    const slots = fanSlots(froms, target);
    const [a, b] = froms.map((from, i) => {
      const end = fanEnd(from, target, slots[i]!, 16);
      return { end, pts: polyline(from, end, slots[i]) };
    });
    for (let i = 1; i < a!.pts.length; i++) {
      for (let j = 1; j < b!.pts.length; j++) {
        const nearEnd = Math.hypot(a!.pts[i]!.x - target.x, a!.pts[i]!.y - target.y) < 12;
        if (nearEnd) continue;
        expect(segmentsCross(a!.pts[i - 1]!, a!.pts[i]!, b!.pts[j - 1]!, b!.pts[j]!)).toBe(false);
      }
    }
  });
});

describe('edge-to-edge aiming', () => {
  const card = (x: number, y: number) => ({ left: x, top: y, right: x + 74, bottom: y + 104 });

  it('leaves a card by the side facing the target', () => {
    expect(edgeToward(card(0, 0), { x: 500, y: 52 })).toEqual({ x: 74, y: 52 });
    expect(edgeToward(card(0, 0), { x: 37, y: -400 })).toEqual({ x: 37, y: 0 });
  });

  it('fires over a neighbour: leaves by the top unless the shot is level', () => {
    expect(exitToward(card(0, 100), { x: 900, y: -100 }).y).toBe(100);
    expect(exitToward(card(0, 100), { x: 900, y: 152 })).toEqual({ x: 74, y: 152 });
  });

  it('stays finite when the source and the target collapse onto the same point', () => {
    // both cards scrolled out below the field: each is a flat line on its bottom edge
    const field = { left: 0, top: 100, right: 500, bottom: 335 };
    const source = clipBox({ left: 33, top: 500, right: 107, bottom: 604 }, field);
    const target = clipBox({ left: 33, top: 380, right: 107, bottom: 484 }, field);
    const to = edgeToward(target, { x: (source.left + source.right) / 2, y: (source.top + source.bottom) / 2 });
    const from = exitToward(source, to);
    expect(from).toEqual({ x: 70, y: 335 });
    const { d, head } = arrowShot(from, to);
    expect(d).not.toContain('NaN');
    expect(head).not.toContain('NaN');
  });

  // The playtest case: two of your blockers side by side in one row, the attacker a quadrant over.
  it('fans two sideways blockers into one attacker without crossing', () => {
    const attacker = card(950, 830);
    const blockers = [card(70, 780), card(150, 780)];
    const center = { x: 987, y: 882 };
    const froms = blockers.map((b) => exitToward(b, center));
    const slots = fanSlots(froms, center);
    const [a, b] = froms.map((from, i) => {
      const end = fanEnd(from, edgeToward(attacker, from), slots[i]!, 16);
      // the tip lands on the attacker's near side, not across the card
      expect(end.x).toBeLessThan(attacker.left + 10);
      return polyline(from, end, slots[i]);
    });
    for (let i = 1; i < a!.length; i++) {
      for (let j = 1; j < b!.length; j++) {
        if (Math.hypot(a![i]!.x - attacker.left, a![i]!.y - 882) < 20) continue;
        expect(segmentsCross(a![i - 1]!, a![i]!, b![j - 1]!, b![j]!)).toBe(false);
      }
    }
  });
});

describe('pickObjectId', () => {
  it('prefers a combatant when a land is stacked on top', () => {
    expect(pickObjectId([215, 229], new Set([217, 229]))).toBe(229);
    expect(pickObjectId([217], new Set([217, 229]))).toBe(217);
    expect(pickObjectId([], new Set([1]))).toBe(null);
  });
});

describe('clipBox', () => {
  const field = { left: 0, top: 100, right: 500, bottom: 400 };

  it('keeps a card that is wholly in view', () => {
    const card = { left: 10, top: 150, right: 110, bottom: 290 };
    expect(clipBox(card, field)).toEqual(card);
  });

  it('cuts a card half scrolled past the field edge', () => {
    expect(clipBox({ left: 10, top: 350, right: 110, bottom: 490 }, field)).toEqual({ left: 10, top: 350, right: 110, bottom: 400 });
  });

  it('collapses a card scrolled out above onto the top edge', () => {
    expect(clipBox({ left: 10, top: -100, right: 110, bottom: 40 }, field)).toEqual({ left: 10, top: 100, right: 110, bottom: 100 });
  });

  it('collapses a card scrolled out to the right onto the right edge', () => {
    expect(clipBox({ left: 600, top: 150, right: 700, bottom: 290 }, field)).toEqual({ left: 500, top: 150, right: 500, bottom: 290 });
  });
});
