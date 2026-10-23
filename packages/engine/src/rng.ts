/**
 * xoshiro128** seeded via splitmix32. The RNG state lives inside GameState so
 * that forking a state (AI lookahead) or replaying an action log with the same
 * seed reproduces every shuffle. Never use Math.random() inside the engine.
 */
export interface RngState {
  s: [number, number, number, number];
}

function splitmix32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x9e3779b9) | 0;
    let t = a ^ (a >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
}

export function seedRng(seed: number): RngState {
  const sm = splitmix32(seed);
  const s: [number, number, number, number] = [sm(), sm(), sm(), sm()];
  if (s.every((x) => x === 0)) s[0] = 1;
  return { s };
}

/**
 * 128 bits loaded straight into the state, with no 32-bit seed in between:
 * `seedRng` reaches only 2^32 states, few enough to search offline from what
 * one seat sees. Copies `words`, so the caller's array is never mutated.
 */
export function rngFromWords(words: readonly [number, number, number, number]): RngState {
  const s: [number, number, number, number] = [words[0] >>> 0, words[1] >>> 0, words[2] >>> 0, words[3] >>> 0];
  if (s.every((x) => x === 0)) s[0] = 1;
  return { s };
}

function rotl(x: number, k: number): number {
  return (x << k) | (x >>> (32 - k));
}

/** Mutates `r`. Only call on an Immer draft or on a state that is not yet shared. */
export function nextU32(r: RngState): number {
  const s = r.s;
  const result = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0;
  const t = s[1] << 9;
  s[2] ^= s[0];
  s[3] ^= s[1];
  s[1] ^= s[2];
  s[0] ^= s[3];
  s[2] ^= t;
  s[3] = rotl(s[3], 11);
  return result;
}

/** Uniform integer in [0, n). */
export function nextInt(r: RngState, n: number): number {
  return Math.floor((nextU32(r) / 4294967296) * n);
}

/** Fisher–Yates, in place. */
export function shuffleInPlace<T>(r: RngState, arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = nextInt(r, i + 1);
    const tmp = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = tmp;
  }
}
