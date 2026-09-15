import { describe, expect, it } from 'vitest';
import { corsHeadersFor, originAllowed, parseCorsOrigins, DEFAULT_CORS_ORIGINS } from '../src/cors';

describe('parseCorsOrigins', () => {
  it('defaults when unset', () => {
    expect(parseCorsOrigins(undefined)).toEqual([...DEFAULT_CORS_ORIGINS]);
    expect(parseCorsOrigins('')).toEqual([...DEFAULT_CORS_ORIGINS]);
  });

  it('splits and trims', () => {
    expect(parseCorsOrigins(' https://a.example/ ,http://localhost:1420 ')).toEqual([
      'https://a.example',
      'http://localhost:1420',
    ]);
  });
});

describe('originAllowed', () => {
  it('matches exact and pages preview wildcard', () => {
    const allowed = ['https://mtg-runner.pages.dev', '*.mtg-runner.pages.dev'];
    expect(originAllowed('https://mtg-runner.pages.dev', allowed)).toBe(true);
    expect(originAllowed('https://abc123.mtg-runner.pages.dev', allowed)).toBe(true);
    expect(originAllowed('https://evil.com', allowed)).toBe(false);
  });
});

describe('corsHeadersFor', () => {
  const origins = 'https://mtg-runner.pages.dev,http://localhost:1420';

  it('reflects allowed Origin with credentials', () => {
    const h = corsHeadersFor(
      new Request('https://edge.test/rooms', {
        method: 'POST',
        headers: { Origin: 'https://mtg-runner.pages.dev' },
      }),
      origins,
    );
    expect(h['Access-Control-Allow-Origin']).toBe('https://mtg-runner.pages.dev');
    expect(h['Access-Control-Allow-Credentials']).toBe('true');
    expect(h['Access-Control-Allow-Methods']).toContain('POST');
  });

  it('never uses * when Origin missing on OPTIONS — falls back to first allowlist entry', () => {
    const h = corsHeadersFor(new Request('https://edge.test/rooms', { method: 'OPTIONS' }), origins);
    expect(h['Access-Control-Allow-Origin']).toBe('https://mtg-runner.pages.dev');
    expect(h['Access-Control-Allow-Credentials']).toBe('true');
    expect(h['Access-Control-Allow-Origin']).not.toBe('*');
  });

  it('omits ACAO for disallowed Origin', () => {
    const h = corsHeadersFor(
      new Request('https://edge.test/rooms', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      }),
      origins,
    );
    expect(h['Access-Control-Allow-Origin']).toBeUndefined();
    expect(h['Access-Control-Allow-Credentials']).toBeUndefined();
  });
});
