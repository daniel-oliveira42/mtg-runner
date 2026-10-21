import { describe, expect, it } from 'vitest';
import { Euler, Quaternion, Vector3 } from 'three';
import { coinPose } from '../src/ui/dice/coinMotion';
import { buildDie, restingQuaternion } from '../src/ui/dice/diceFaces';

const coin = buildDie(2);
const front = restingQuaternion(coin.faces[0]!);
const tilt = new Quaternion().setFromEuler(new Euler(-0.2, 0.16, 0));
const axis = new Vector3(1, 0, 0);
const durations = [275, 500, 550, 1000, 1100, 2000, 4000];

function orientation(t: number, value: number, duration: number) {
  const p = coinPose(t, value, duration, true);
  return front.clone().premultiply(new Quaternion().setFromAxisAngle(axis, p.flip))
    .premultiply(new Quaternion().setFromEuler(new Euler(-0.2, p.yaw, p.wobble)));
}

describe('coin toss', () => {
  it.each([1, 2])('settles upright on result %i with no correction when the model takes over', (value) => {
    const target = restingQuaternion(coin.faces[value - 1]!).premultiply(tilt);
    for (const duration of durations) {
      expect(orientation(0, value, duration).angleTo(front.clone().premultiply(tilt))).toBeLessThan(1e-6);
      expect(orientation(1, value, duration).angleTo(target)).toBeLessThan(2e-6);
      for (let t = 0.85; t <= 1; t += 0.01) {
        const normal = coin.faces[value - 1]!.normal.clone().applyQuaternion(orientation(t, value, duration));
        expect(normal.z).toBeGreaterThan(0.5);
      }
    }
  });

  it('shows both faces and an edge during the toss, even at 30 fps and accelerated playback', () => {
    for (const duration of durations) {
      for (const value of [1, 2]) {
        const facing: number[] = [];
        for (let ms = 0; ms < duration; ms += 1000 / 30) {
          facing.push(coin.faces[0]!.normal.clone().applyQuaternion(orientation(ms / duration, value, duration)).z);
        }
        expect(Math.max(...facing)).toBeGreaterThan(0.7);
        expect(Math.min(...facing)).toBeLessThan(-0.7);
        expect(facing.some((z) => Math.abs(z) < 0.6)).toBe(true);
      }
    }
  });

  it('stays inside the camera throughout the flight and comes down before the result', () => {
    for (let t = 0; t <= 1; t += 0.005) {
      const p = coinPose(t, 2, 2000, true);
      const cameraHalfHeight = p.cameraZ * Math.tan(15 * Math.PI / 180);
      expect(p.height + 1).toBeLessThan(cameraHalfHeight);
    }
    const end = coinPose(1, 2, 2000, true);
    expect(end.height).toBeCloseTo(0);
    expect(end.wobble).toBeCloseTo(0);
    expect(end.cameraZ).toBeCloseTo(4.5);
    expect(orientation(0.995, 2, 2000).angleTo(orientation(1, 2, 2000))).toBeLessThan(0.01);
  });
});
