/**
 * Inverse patches between two neighbouring GameStates, in Immer's patch format,
 * so the rewind ring can be stored as one full state plus small diffs instead
 * of one full state per entry. The engine's states come out of Immer and share
 * every untouched branch by reference, so the walk only descends where the
 * references differ — a draw touches a hand, a library and a few counters.
 *
 * States are plain JSON (no Map/Set/class), and `undefined` counts as absent,
 * the same as after a round trip through storage.
 */
import { applyPatches, enablePatches, type Patch } from 'immer';

enablePatches();

export type { Patch };

type Path = (string | number)[];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Patches that turn `from` into `to`. */
export function diffState(from: unknown, to: unknown): Patch[] {
  const out: Patch[] = [];
  diff(from, to, [], out);
  return out;
}

function diff(from: unknown, to: unknown, path: Path, out: Patch[]): void {
  if (from === to) return;
  if (Array.isArray(from) && Array.isArray(to)) return diffArray(from, to, path, out);
  if (isRecord(from) && isRecord(to)) return diffRecord(from, to, path, out);
  out.push({ op: 'replace', path, value: to });
}

function diffRecord(from: Record<string, unknown>, to: Record<string, unknown>, path: Path, out: Patch[]): void {
  for (const key of Object.keys(from)) {
    if (from[key] !== undefined && to[key] === undefined) out.push({ op: 'remove', path: [...path, key] });
  }
  for (const key of Object.keys(to)) {
    const value = to[key];
    if (value === undefined) continue;
    if (from[key] === undefined) out.push({ op: 'add', path: [...path, key], value });
    else diff(from[key], value, [...path, key], out);
  }
}

/**
 * Keeps the common head and tail and rewrites only the middle, so drawing
 * from the top of a 90-card library is one `remove`, not 90 `replace`s.
 */
function diffArray(from: unknown[], to: unknown[], path: Path, out: Patch[]): void {
  const shortest = Math.min(from.length, to.length);
  let head = 0;
  while (head < shortest && from[head] === to[head]) head++;
  let tail = 0;
  while (tail < shortest - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  const fromMid = from.length - head - tail;
  const toMid = to.length - head - tail;
  const common = Math.min(fromMid, toMid);
  for (let i = 0; i < common; i++) diff(from[head + i], to[head + i], [...path, head + i], out);
  // each remove shifts the rest left, so the same index takes them all in turn
  for (let i = common; i < fromMid; i++) out.push({ op: 'remove', path: [...path, head + common] });
  for (let i = common; i < toMid; i++) out.push({ op: 'add', path: [...path, head + i], value: to[head + i] });
}

export function applyUndo<T extends object>(state: T, patches: Patch[]): T {
  return applyPatches(state, patches);
}
