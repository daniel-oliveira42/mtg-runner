import { describe, expect, it } from 'vitest';
import { Euler, Quaternion } from 'three';
import { buildDie, restingQuaternion, type DieSides } from '../src/ui/dice/diceFaces';
import { rollPath, rollTurns } from '../src/ui/dice/rollPath';

const SIDES: DieSides[] = [2, 6, 20];
// the rest poses diceScene.ts uses: the d6 and the coin a touch off face-on
const TILT: Record<DieSides, Quaternion> = {
  2: new Quaternion().setFromEuler(new Euler(-0.2, 0.16, 0)),
  6: new Quaternion().setFromEuler(new Euler(-0.2, 0.22, 0)),
  20: new Quaternion(),
};

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Every roll the table plays: each face, from a handful of idle poses, at the stage and plate durations. */
function* rolls() {
  for (const sides of SIDES) {
    const die = buildDie(sides);
    for (const face of die.faces) {
      for (let seed = 1; seed <= 6; seed++) {
        const rand = seeded(seed * 97 + face.value);
        const start = new Quaternion(rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
        const target = restingQuaternion(face).premultiply(TILT[sides]);
        const durationMs = [1000, 1100, 2000][seed % 3]!;
        const path = rollPath(start, target, { turns: rollTurns(durationMs), spins: seed % 2, rand });
        yield { sides, die, face, start, target, path };
      }
    }
  }
}

describe('a die rolling', () => {
  it('starts where it idled and comes to rest exactly on the rolled face', () => {
    for (const { start, target, path } of rolls()) {
      expect(path(0).angleTo(start)).toBeLessThan(1e-6);
      expect(path(1).angleTo(target)).toBeLessThan(1e-6);
    }
  });

  it('shows the rolled value on top through the landing, never another face', () => {
    for (const { sides, die, face, path } of rolls()) {
      for (let t = 0.8; t <= 1; t += 0.01) {
        const q = path(t);
        const top = die.faces.reduce((best, f) => (f.normal.clone().applyQuaternion(q).z > best.normal.clone().applyQuaternion(q).z ? f : best));
        expect({ sides, t, top: top.value }).toEqual({ sides, t, top: face.value });
      }
    }
  });

  it('slows down onto the face with no last-moment turn', () => {
    for (const { path } of rolls()) {
      for (let t = 0.7; t < 1; t += 0.01) {
        expect(path(t).angleTo(path(t + 0.01))).toBeLessThan(0.08);
      }
    }
  });
});
