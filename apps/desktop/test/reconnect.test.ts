import { describe, expect, it } from 'vitest';
import { backoffMs, isTerminalClose, MAX_ATTEMPTS, reasonCopy } from '../src/game/reconnect';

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

  it('treats the room going back to its waiting room (4410, "Próxima partida") as terminal', () => {
    expect(isTerminalClose(4410, 'next game')).toBe(true);
  });

  it('treats the DO TTL expiry (1001 "room expired") as terminal', () => {
    expect(isTerminalClose(1001, 'room expired')).toBe(true);
  });

  it('does NOT treat a generic 1001 (e.g. a Worker deploy) as terminal', () => {
    // "host encerrado" — a deploy the client should retry through, not a dead end.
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

describe('reasonCopy', () => {
  it('translates a displaced seat into player-facing copy', () => {
    expect(reasonCopy('replaced')).toBe('outra aba ou dispositivo assumiu este assento');
  });

  it('translates a room expiry into player-facing copy', () => {
    expect(reasonCopy('room expired')).toBe('a sala expirou');
  });

  it('tells a rolled-back save and a room that did not load apart, and retries both', () => {
    expect(reasonCopy('save failed')).toBe('a sala não conseguiu salvar a última jogada e voltou à anterior');
    expect(reasonCopy('room unavailable')).toBe('a sala não carregou; tente de novo daqui a pouco');
    expect(isTerminalClose(1011, 'save failed')).toBe(false);
    expect(isTerminalClose(1011, 'room unavailable')).toBe(false);
  });

  it('passes through any other non-empty reason unchanged', () => {
    expect(reasonCopy('erro de conexão com o host')).toBe('erro de conexão com o host');
    expect(reasonCopy('host encerrado')).toBe('host encerrado');
  });

  it('never surfaces a raw close code — falls back to a plain sentence', () => {
    expect(reasonCopy('')).toBe('a conexão caiu');
  });
});

describe('MAX_ATTEMPTS', () => {
  it('is a small, sane bound', () => {
    expect(MAX_ATTEMPTS).toBeGreaterThan(0);
    expect(MAX_ATTEMPTS).toBeLessThan(20);
  });
});
