/**
 * The path a die takes from wherever it is to the face the engine already
 * settled, as a pure function of time — so the last face to come up is the
 * result, with no correction at the end. Pure three.js math, run under vitest.
 *
 *   Q(t) = Roll(t) · Spin(t) · slerp(start, target, e(t))
 *
 * Roll tumbles over the edges (an axis in the table's plane, XY), Spin turns
 * the die flat on the table (Z — the face on top stays on top). Both wind down
 * whole turns, so they are the identity at t = 0 (no jump from the idle pose)
 * and at t = 1 (exactly on the target), and their speed falls to zero with
 * (1 − t)². The base reaches the target early, hidden under the fast tumble, so
 * what is left at the end is the die rolling up onto the rolled face and
 * rocking once on its edge.
 */
import { Quaternion, Vector3 } from 'three';

export interface RollPathOptions {
  /** whole tumbles over the edges */
  turns: number;
  /** whole turns flat on the table */
  spins: number;
  /** share of the duration over which the start pose blends into the target (default 0.55) */
  blend?: number;
  rand?: () => number;
}

/** Peak of the rock on landing, in radians — far below what would tip another d20 face up (~0.36). */
const ROCK = 0.08;
/** The rock plays over the last share of the roll. */
const ROCK_FROM = 0.8;
const Z = new Vector3(0, 0, 1);

/** About one tumble every 600 ms, never fewer than one. */
export function rollTurns(durationMs: number): number {
  return Math.max(1, Math.round(durationMs / 600));
}

export function rollPath(start: Quaternion, target: Quaternion, opts: RollPathOptions): (t: number, out?: Quaternion) => Quaternion {
  const rand = opts.rand ?? Math.random;
  const blend = opts.blend ?? 0.55;
  const heading = rand() * Math.PI * 2;
  const axis = new Vector3(Math.cos(heading), Math.sin(heading), 0);
  const spinSign = rand() < 0.5 ? -1 : 1;
  const from = start.clone();
  const to = target.clone();
  const roll = new Quaternion();
  const spin = new Quaternion();
  return (t, out = new Quaternion()) => {
    const k = Math.min(1, Math.max(0, t));
    const left = Math.pow(1 - k, 3);
    const e = smoothstep(Math.min(1, k / blend));
    out.copy(from).slerp(to, e);
    spin.setFromAxisAngle(Z, spinSign * Math.PI * 2 * opts.spins * left);
    roll.setFromAxisAngle(axis, Math.PI * 2 * opts.turns * left - rock(k));
    return out.premultiply(spin).premultiply(roll);
  };
}

/** Past the target and back, once, damped to rest at t = 1. */
function rock(t: number): number {
  if (t <= ROCK_FROM) return 0;
  const u = (t - ROCK_FROM) / (1 - ROCK_FROM);
  return ROCK * Math.sin(u * Math.PI * 2) * (1 - u);
}

function smoothstep(x: number): number {
  return x * x * (3 - 2 * x);
}
