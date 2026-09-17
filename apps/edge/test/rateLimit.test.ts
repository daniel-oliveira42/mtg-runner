import { describe, expect, it } from 'vitest';
import { FEEDBACK_LIMIT, FEEDBACK_WINDOW_MS } from '../src/feedback';
import { consume, identityKind, rateLimitIdentity, ROOM_CREATE_LIMIT, ROOM_CREATE_WINDOW_MS } from '../src/rateLimit';
import { ROOM_TTL_MS } from '../src/ttl';

describe('room create rate limit', () => {
  it('allows up to the window limit then denies with retryAfter', () => {
    const now = 1_000_000;
    let stamps: number[] = [];
    for (let i = 0; i < ROOM_CREATE_LIMIT; i++) {
      const r = consume(stamps, now + i);
      expect(r.ok).toBe(true);
      if (r.ok) stamps = r.stamps;
    }
    const denied = consume(stamps, now + ROOM_CREATE_LIMIT);
    expect(denied.ok).toBe(false);
    if (denied.ok) return;
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    expect(denied.retryAfterMs).toBeLessThanOrEqual(ROOM_CREATE_WINDOW_MS);
  });

  it('forgets stamps that aged out of the window', () => {
    const now = 50_000;
    const old = consume([now - ROOM_CREATE_WINDOW_MS], now);
    expect(old.ok).toBe(true);
    if (old.ok) expect(old.stamps).toEqual([now]);
  });

  it('honours a caller-supplied window, so /feedback gets its own budget', () => {
    const now = 1_000_000;
    let stamps: number[] = [];
    for (let i = 0; i < FEEDBACK_LIMIT; i++) {
      const r = consume(stamps, now + i, FEEDBACK_LIMIT, FEEDBACK_WINDOW_MS);
      expect(r.ok).toBe(true);
      if (r.ok) stamps = r.stamps;
    }
    // Past the feedback budget, but still well inside the stricter room budget.
    expect(FEEDBACK_LIMIT).toBeGreaterThan(ROOM_CREATE_LIMIT);
    const denied = consume(stamps, now + FEEDBACK_LIMIT, FEEDBACK_LIMIT, FEEDBACK_WINDOW_MS);
    expect(denied.ok).toBe(false);
    if (denied.ok) return;
    expect(denied.retryAfterMs).toBeLessThanOrEqual(FEEDBACK_WINDOW_MS);
  });

  it('keys by Access email when present, otherwise IP', () => {
    const req = new Request('https://edge.example/rooms', {
      headers: { 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '1.2.3.4' },
    });
    expect(rateLimitIdentity(req, 'A@Example.com')).toBe('email:a@example.com');
    expect(rateLimitIdentity(req)).toBe('ip:203.0.113.9');
    expect(identityKind('email:a@example.com')).toBe('email');
    expect(identityKind('ip:203.0.113.9')).toBe('ip');
  });
});

describe('room TTL', () => {
  it('is six idle hours', () => {
    expect(ROOM_TTL_MS).toBe(6 * 60 * 60 * 1000);
  });
});
