import { describe, expect, it } from 'vitest';
import { gateAccess, issuerFor, type Jwks } from '../src/access';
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

  it('keys proxied requests by the Access JWT email, not the IP', async () => {
    const { publicKey, privateKey } = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    );
    const jwk = (await crypto.subtle.exportKey('jwk', publicKey)) as Jwks['keys'][number];
    jwk.kid = 'k1';
    const now = 1_700_000_000_000;
    const team = 'friends.cloudflareaccess.com';
    const cfg = { teamDomain: team, aud: 'aud', now, fetchJwks: async (): Promise<Jwks> => ({ keys: [jwk] }) };
    const env = { EDGE_PROXY_SECRET: 's3cret', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: 'aud' };
    const b64url = (s: string | ArrayBuffer) =>
      btoa(typeof s === 'string' ? s : String.fromCharCode(...new Uint8Array(s)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');

    async function keyFor(email: string): Promise<string> {
      const h = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1' }));
      const p = b64url(JSON.stringify({ aud: 'aud', iss: issuerFor(team), exp: now / 1000 + 600, email }));
      const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${h}.${p}`));
      // Every proxied request reaches the Worker from the same Pages egress IP.
      const req = new Request('https://edge.example/rooms', {
        method: 'POST',
        headers: {
          'CF-Connecting-IP': '198.51.100.1',
          'X-Mesao-Proxy-Secret': 's3cret',
          'Cf-Access-Jwt-Assertion': `${h}.${p}.${b64url(sig)}`,
        },
      });
      const access = await gateAccess(req, env, cfg);
      expect(access.ok).toBe(true);
      return rateLimitIdentity(req, access.ok ? access.email : undefined);
    }

    const a = await keyFor('Amigo@example.com');
    const b = await keyFor('outro@example.com');
    expect(a).toBe('email:amigo@example.com');
    expect(b).toBe('email:outro@example.com');
    expect(identityKind(a)).toBe('email');

    // Proxy without JWT config: no email to key by, so the IP is the fallback.
    const bare = new Request('https://edge.example/rooms', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.1', 'X-Mesao-Proxy-Secret': 's3cret' },
    });
    const access = await gateAccess(bare, { EDGE_PROXY_SECRET: 's3cret' });
    expect(rateLimitIdentity(bare, access.ok ? access.email : undefined)).toBe('ip:198.51.100.1');
  });
});

describe('room TTL', () => {
  it('is six idle hours', () => {
    expect(ROOM_TTL_MS).toBe(6 * 60 * 60 * 1000);
  });
});
