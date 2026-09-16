import { describe, expect, it } from 'vitest';
import { backoffMs, isTerminalClose, MAX_ATTEMPTS } from '../src/game/reconnect';

describe('backoffMs', () => {
  it('doubles from a 500ms base, +-20% jitter', () => {
    expect(backoffMs(0, () => 0.5)).toBe(500); // rnd()=0.5 -> zero jitter
    expect(backoffMs(1, () => 0.5)).toBe(1000);
    expect(backoffMs(2, () => 0.5)).toBe(2000);
  });

  it('caps at 15s regardless of how large `attempt` gets', () => {
    expect(backoffMs(10, () => 0.5)).toBe(15_000);
    expect(backoffMs(30, () => 0.5)).toBe(15_000);
  });

  it('applies jitter within +-20% of the raw value', () => {
    const raw = 500 * 2 ** 3; // attempt 3
    expect(backoffMs(3, () => 1)).toBe(Math.round(raw * 1.2));
    expect(backoffMs(3, () => 0)).toBe(Math.round(raw * 0.8));
  });

  it('is never negative', () => {
    expect(backoffMs(0, () => 0)).toBeGreaterThan(0);
  });
});

describe('isTerminalClose', () => {
  it('treats a displaced seat (4409, or reason "replaced") as terminal', () => {
    expect(isTerminalClose(4409, 'replaced')).toBe(true);
    expect(isTerminalClose(4409, '')).toBe(true);
  });

  it('treats the DO TTL expiry (1001 "room expired") as terminal', () => {
    expect(isTerminalClose(1001, 'room expired')).toBe(true);
  });

  it('does NOT treat a generic 1001 (e.g. hostServer graceful shutdown) as terminal', () => {
    // "host encerrado" — a `pnpm host` restart the client should retry through.
    expect(isTerminalClose(1001, 'host encerrado')).toBe(false);
  });

  it('treats protocol-level rejections (4000-4003) as terminal', () => {
    expect(isTerminalClose(4000, 'no seat')).toBe(true);
    expect(isTerminalClose(4003, 'invalid token')).toBe(true);
  });

  it('does not treat an ordinary drop as terminal', () => {
    expect(isTerminalClose(1006, '')).toBe(false);
    expect(isTerminalClose(1011, 'no room')).toBe(false);
  });
});

describe('MAX_ATTEMPTS', () => {
  it('is a small, sane bound', () => {
    expect(MAX_ATTEMPTS).toBeGreaterThan(0);
    expect(MAX_ATTEMPTS).toBeLessThan(20);
  });
});
