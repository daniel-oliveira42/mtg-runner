import { describe, expect, it, vi } from 'vitest';
import { reloadForNewBuild, STALE_RELOAD_WINDOW_MS } from '../src/game/staleBuild';

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe('reloadForNewBuild', () => {
  it('reloads a tab whose build is gone, then lets a second failure in the same minute show its error', () => {
    const store = memoryStore();
    const reload = vi.fn();
    expect(reloadForNewBuild(store, 1_000, reload)).toBe(true);
    expect(reloadForNewBuild(store, 1_000 + STALE_RELOAD_WINDOW_MS - 1, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    // a later deploy gets its own reload
    expect(reloadForNewBuild(store, 1_000 + STALE_RELOAD_WINDOW_MS, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('still reloads once when storage is blocked', () => {
    const reload = vi.fn();
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(reloadForNewBuild(blocked, 1_000, reload)).toBe(true);
    expect(reloadForNewBuild(null, 1_000, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
