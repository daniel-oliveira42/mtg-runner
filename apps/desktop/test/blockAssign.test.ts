import { describe, expect, it } from 'vitest';
import { arrowheadPoints, cubicArrowPath, fanOffset, pickObjectId, resolveBlockGesture } from '../src/ui/blockAssign';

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

describe('pickObjectId', () => {
  it('prefers a combatant when a land is stacked on top', () => {
    expect(pickObjectId([215, 229], new Set([217, 229]))).toBe(229);
    expect(pickObjectId([217], new Set([217, 229]))).toBe(217);
    expect(pickObjectId([], new Set([1]))).toBe(null);
  });
});
