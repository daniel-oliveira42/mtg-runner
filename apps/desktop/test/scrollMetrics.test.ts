import { describe, expect, it } from 'vitest';
import { scrollDestination, scrollLimits } from '../src/ui/scrollMetrics';

describe('horizontal scroll navigation', () => {
  it('has no controls for empty content, exact fits or insignificant overflow', () => {
    for (const content of [0, 200, 200.5, 201, 204, 208]) {
      expect(scrollLimits(200, content, 0)).toEqual({ overflow: false, previous: false, next: false });
    }
  });
  it('does not let reserved arrow space sustain overflow after content shrinks', () => {
    expect(scrollLimits(328, 400, 30, 400)).toEqual({ overflow: false, previous: false, next: false });
    expect(scrollLimits(328, 408, 30, 400).overflow).toBe(false);
    expect(scrollLimits(328, 420, 30, 400)).toEqual({ overflow: true, previous: true, next: true });
  });
  it('does not offer navigation on hidden viewports or stale scroll positions', () => {
    expect(scrollLimits(0, 300, 50)).toEqual({ overflow: false, previous: false, next: false });
    expect(scrollLimits(400, 200, 50)).toEqual({ overflow: false, previous: false, next: false });
  });
  it('offers only the available directions at each boundary', () => {
    expect(scrollLimits(200, 600, 0)).toEqual({ overflow: true, previous: false, next: true });
    expect(scrollLimits(200, 600, 160)).toEqual({ overflow: true, previous: true, next: true });
    expect(scrollLimits(200, 600, 399.5)).toEqual({ overflow: true, previous: true, next: false });
  });
  it('advances 80 percent of the viewport and clamps both ends', () => {
    expect(scrollDestination(200, 600, 0, 1)).toBe(160);
    expect(scrollDestination(200, 600, 160, -1)).toBe(0);
    expect(scrollDestination(200, 600, 350, 1)).toBe(400);
    expect(scrollDestination(200, 600, 50, -1)).toBe(0);
  });
  it('adapts to resized viewports and removed content', () => {
    expect(scrollDestination(400, 600, 100, 1)).toBe(200);
    expect(scrollDestination(700, 600, 400, -1)).toBe(0);
    expect(scrollLimits(700, 600, 0).overflow).toBe(false);
  });
});
