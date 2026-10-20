import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pointerFrame } from '../src/ui/pointerFrame';

describe('pointer frame', () => {
  let pending: Map<number, FrameRequestCallback>;
  beforeEach(() => {
    pending = new Map();
    let next = 0;
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { pending.set(++next, fn); return next; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { pending.delete(id); });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('hit-tests only the latest pointer position once per frame', () => {
    const hit = vi.fn();
    const frame = pointerFrame(hit);
    frame.move(1, 2);
    frame.move(3, 4);
    expect(pending.size).toBe(1);
    expect(hit).not.toHaveBeenCalled();
    const callback = [...pending.values()][0]!;
    pending.clear();
    callback(0);
    expect(hit.mock.calls).toEqual([[3, 4]]);
    frame.move(5, 6);
    expect(pending.size).toBe(1);
  });

  it('uses the release position immediately even before the queued frame', () => {
    const hit = vi.fn();
    const frame = pointerFrame(hit);
    frame.move(1, 2);
    frame.finish(8, 9);
    expect(pending.size).toBe(0);
    expect(hit.mock.calls).toEqual([[8, 9]]);
  });

  it('cancels pending hit-tests on Escape, blur or teardown', () => {
    const hit = vi.fn();
    const frame = pointerFrame(hit);
    frame.move(1, 2);
    frame.cancel();
    expect(pending.size).toBe(0);
    expect(hit).not.toHaveBeenCalled();
  });
});
