import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreparedArt, waitForArt } from '../src/game/preparedArt';

function fixture() {
  const images: { src: string; naturalWidth: number; onload: (() => void) | null; onerror: (() => void) | null; decode: ReturnType<typeof vi.fn> }[] = [];
  const cache = new PreparedArt(() => {
    const image = { src: '', naturalWidth: 488, onload: null, onerror: null, decode: vi.fn(() => Promise.resolve()) };
    images.push(image);
    return image as unknown as HTMLImageElement;
  });
  return { cache, images };
}

describe('opening image preparation', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('deduplicates URLs and waits for decode, not just load', async () => {
    const { cache, images } = fixture();
    const first = cache.prepare('/one');
    expect(cache.prepare('/one')).toBe(first);
    let decode!: () => void;
    images[0].decode.mockImplementation(() => new Promise<void>((resolve) => { decode = resolve; }));
    images[0].onload!();
    expect(cache.ready('/one')).toBe(false);
    decode();
    expect(await first).toBe(true);
    expect(cache.ready('/one')).toBe(true);
    expect(images).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases presentation after 1500ms and allows a late image to finish', async () => {
    const { cache, images } = fixture();
    const done = vi.fn();
    void waitForArt(['/slow', '/slow'], new AbortController().signal, cache).then(done);
    await vi.advanceTimersByTimeAsync(1499);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();
    expect(cache.ready('/slow')).toBe(false);
    images[0].onload!();
    await cache.prepare('/slow');
    expect(cache.ready('/slow')).toBe(true);
    expect(images).toHaveLength(1);
  });

  it('handles failed downloads, failed decode and absent art without blocking', async () => {
    const { cache, images } = fixture();
    const failed = cache.prepare('/failed');
    images[0].onerror!();
    expect(await failed).toBe(false);
    const corrupt = cache.prepare('/corrupt');
    images[1].decode.mockRejectedValue(new Error('bad image'));
    images[1].onload!();
    expect(await corrupt).toBe(false);
    await waitForArt(['/failed', '/corrupt'], new AbortController().signal, cache);
    await waitForArt([], new AbortController().signal, cache);
    expect(cache.ready(undefined)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels one presentation deadline without cancelling shared preloads', async () => {
    const { cache, images } = fixture();
    const abort = new AbortController();
    const waiting = waitForArt(['/one'], abort.signal, cache);
    abort.abort();
    await waiting;
    images[0].onload!();
    expect(await cache.prepare('/one')).toBe(true);
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await waitForArt(['/never'], alreadyAborted.signal, cache);
    expect(images).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds hung requests and the decoded image cache', async () => {
    const { cache, images } = fixture();
    const hung = cache.prepare('/hung');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await hung).toBe(false);
    expect(images[0].onload).toBeNull();
    for (let i = 0; i < 129; i++) {
      const request = cache.prepare(`/${i}`);
      images[images.length - 1].onload!();
      await request;
    }
    expect(cache.ready('/0')).toBe(false);
    expect(cache.ready('/128')).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
