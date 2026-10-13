import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { accentOf, buildDie, restingQuaternion, type DieSides } from '../src/ui/dice/diceFaces';

const SIDES: DieSides[] = [2, 6, 20];

describe('dice faces', () => {
  it.each(SIDES)('d%i carries every value exactly once', (sides) => {
    const die = buildDie(sides);
    expect(die.faces.map((f) => f.value)).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
  });

  it.each([
    [6, 7],
    [20, 21],
  ] as const)('d%i opposite faces add up to %i', (sides, total) => {
    const die = buildDie(sides);
    for (const f of die.faces) {
      const opposite = die.faces.find((o) => o.normal.dot(f.normal) < -0.99)!;
      expect(f.value + opposite.value).toBe(total);
    }
  });

  it.each(SIDES)('d%i comes to rest with the rolled value facing the camera, upright', (sides) => {
    const die = buildDie(sides);
    for (const f of die.faces) {
      const q = restingQuaternion(f);
      const n = f.normal.clone().applyQuaternion(q);
      const up = f.up.clone().applyQuaternion(q);
      expect(n.distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-6);
      expect(up.x).toBeCloseTo(0, 6);
      expect(up.y).toBeGreaterThan(0.99);
    }
  });

  it('only a natural 20 or 1 on the d20 is an accent', () => {
    expect(accentOf(20, 20)).toBe('crit');
    expect(accentOf(20, 1)).toBe('fumble');
    expect(accentOf(20, 14)).toBeNull();
    expect(accentOf(6, 1)).toBeNull();
    expect(accentOf(20, null)).toBeNull();
  });
});
