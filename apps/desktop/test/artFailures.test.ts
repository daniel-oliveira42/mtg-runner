import { afterEach, describe, expect, it, vi } from 'vitest';
import { ART_RETRY_MS, isArtFailed, markArtFailed, resetArtFailures } from '../src/ui/artFailures';

const URL_A = 'https://cards.example/a.jpg';

describe('art failures', () => {
  afterEach(() => {
    resetArtFailures();
    vi.useRealTimers();
  });

  it('marks a failed URL and recovers when a background retry loads', () => {
    vi.useFakeTimers();
    const probes: string[] = [];
    resetArtFailures((src, ok) => { probes.push(src); ok(); });
    markArtFailed(URL_A);
    expect(isArtFailed(URL_A)).toBe(true);
    expect(isArtFailed('https://cards.example/b.jpg')).toBe(false);
    vi.advanceTimersByTime(ART_RETRY_MS[0]!);
    expect(probes).toEqual([URL_A]);
    expect(isArtFailed(URL_A)).toBe(false);
  });

  it('retries a bounded number of times, then stays the text frame', () => {
    vi.useFakeTimers();
    let probes = 0;
    resetArtFailures((_src, _ok, fail) => { probes++; fail(); });
    markArtFailed(URL_A);
    markArtFailed(URL_A); // every copy of the card fires onError: one schedule
    vi.advanceTimersByTime(ART_RETRY_MS.reduce((a, b) => a + b, 0) * 2);
    expect(probes).toBe(ART_RETRY_MS.length);
    expect(isArtFailed(URL_A)).toBe(true);
  });

  it('no art is never a failure', () => {
    expect(isArtFailed(undefined)).toBe(false);
  });
});
