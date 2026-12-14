import { afterEach, describe, expect, it } from 'vitest';
import {
  accessConfigFromEnv,
  accessJwtFromRequest,
  clearJwksCache,
  gateAccess,
  issuerFor,
  shouldGateAccess,
  verifyAccessJwt,
  type Jwks,
} from '../src/access';

const TEAM = 'friends.cloudflareaccess.com';
const AUD = 'audience-tag-from-zero-trust';
const KID = 'test-1';

function b64url(bytes: ArrayBuffer | Uint8Array | string): string {
  const u8 =
    typeof bytes === 'string'
      ? new TextEncoder().encode(bytes)
      : bytes instanceof Uint8Array
        ? bytes
        : new Uint8Array(bytes);
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function rsaPair() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
}

async function signJwt(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: KID, typ: 'JWT' },
): Promise<string> {
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}

describe('Access JWT gate', () => {
  afterEach(() => clearJwksCache());

  it('skips verification when env vars are unset', async () => {
    expect(accessConfigFromEnv({})).toBeNull();
    expect(accessConfigFromEnv({ ACCESS_TEAM_DOMAIN: '  ', ACCESS_AUD: AUD })).toBeNull();
    const res = await gateAccess(new Request('https://edge.example/rooms', { method: 'POST' }), {});
    expect(res).toEqual({ ok: true, skipped: true });
  });

  it('does not gate CORS preflight or health', () => {
    expect(shouldGateAccess('OPTIONS', '/rooms')).toBe(false);
    expect(shouldGateAccess('GET', '/')).toBe(false);
    expect(shouldGateAccess('GET', '/health')).toBe(false);
    expect(shouldGateAccess('POST', '/rooms')).toBe(true);
    expect(shouldGateAccess('GET', '/rooms/abc')).toBe(true);
  });

  it('does not gate browser WebSocket upgrades (seat token is the auth)', async () => {
    expect(shouldGateAccess('GET', '/rooms/abc', 'websocket')).toBe(false);
    expect(shouldGateAccess('GET', '/rooms/abc', 'WebSocket')).toBe(false);
    // POST with a spoofed Upgrade still requires the proxy secret / JWT.
    expect(shouldGateAccess('POST', '/rooms', 'websocket')).toBe(true);

    const env = { EDGE_PROXY_SECRET: 's3cret' };
    const ws = await gateAccess(
      new Request('https://e/rooms/abc?seat=0&token=t', {
        headers: { Upgrade: 'websocket', Connection: 'Upgrade' },
      }),
      env,
    );
    expect(ws).toEqual({ ok: true, skipped: true });

    const spoofedPost = await gateAccess(
      new Request('https://e/rooms', { method: 'POST', headers: { Upgrade: 'websocket' } }),
      env,
    );
    expect(spoofedPost.ok).toBe(false);
  });

  it('accepts EDGE_PROXY_SECRET and refuses when secret is set but missing', async () => {
    const env = { EDGE_PROXY_SECRET: 's3cret' };
    const ok = await gateAccess(
      new Request('https://e/rooms', { method: 'POST', headers: { 'X-Mesao-Proxy-Secret': 's3cret' } }),
      env,
    );
    // No JWT config: the proxy is trusted, but nobody's email is made up.
    expect(ok).toEqual({ ok: true });
    const denied = await gateAccess(new Request('https://e/rooms', { method: 'POST' }), env);
    expect(denied.ok).toBe(false);
  });

  it('reads the assertion header or CF_Authorization cookie', () => {
    expect(accessJwtFromRequest(new Request('https://e', { headers: { 'Cf-Access-Jwt-Assertion': 'abc.def.ghi' } }))).toBe(
      'abc.def.ghi',
    );
    expect(
      accessJwtFromRequest(new Request('https://e', { headers: { Cookie: 'other=1; CF_Authorization=abc.def.ghi' } })),
    ).toBe('abc.def.ghi');
  });

  it('accepts a valid RS256 token and rejects aud/exp/sig failures', async () => {
    const { publicKey, privateKey } = await rsaPair();
    const jwk = (await crypto.subtle.exportKey('jwk', publicKey)) as Jwks['keys'][number];
    jwk.kid = KID;
    jwk.alg = 'RS256';
    const now = 1_700_000_000_000;
    const cfg = {
      teamDomain: TEAM,
      aud: AUD,
      now,
      fetchJwks: async (): Promise<Jwks> => ({ keys: [jwk] }),
    };
    const body = {
      aud: AUD,
      iss: issuerFor(TEAM),
      exp: Math.floor(now / 1000) + 600,
      email: 'dan@example.com',
    };
    const token = await signJwt(privateKey, body);
    const ok = await verifyAccessJwt(token, cfg);
    expect(ok).toEqual({ ok: true, email: 'dan@example.com' });

    const wrongAud = await signJwt(privateKey, { ...body, aud: 'other' });
    expect(await verifyAccessJwt(wrongAud, cfg)).toEqual({ ok: false, error: 'aud' });

    const expired = await signJwt(privateKey, { ...body, exp: Math.floor(now / 1000) - 120 });
    expect(await verifyAccessJwt(expired, cfg)).toEqual({ ok: false, error: 'exp' });

    const tampered = token.replace(/\.[^.]+$/, '.aaaa');
    expect((await verifyAccessJwt(tampered, cfg)).ok).toBe(false);
  });

  describe('behind the Pages proxy with JWT configured', () => {
    const env = { EDGE_PROXY_SECRET: 's3cret', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
    const now = 1_700_000_000_000;

    async function setup() {
      const { publicKey, privateKey } = await rsaPair();
      const jwk = (await crypto.subtle.exportKey('jwk', publicKey)) as Jwks['keys'][number];
      jwk.kid = KID;
      jwk.alg = 'RS256';
      const cfg = { teamDomain: TEAM, aud: AUD, now, fetchJwks: async (): Promise<Jwks> => ({ keys: [jwk] }) };
      const sign = (email: string) =>
        signJwt(privateKey, { aud: AUD, iss: issuerFor(TEAM), exp: Math.floor(now / 1000) + 600, email });
      return { cfg, sign };
    }

    function proxied(headers: Record<string, string>): Request {
      return new Request('https://edge.example/rooms', { method: 'POST', headers });
    }

    it('takes the email from the forwarded Access JWT (Google login)', async () => {
      const { cfg, sign } = await setup();
      const token = await sign('amigo@example.com');
      const res = await gateAccess(
        proxied({ 'X-Mesao-Proxy-Secret': 's3cret', 'Cf-Access-Jwt-Assertion': token }),
        env,
        cfg,
      );
      expect(res).toEqual({ ok: true, email: 'amigo@example.com' });
    });

    it('refuses the proxy secret alone when the JWT is missing or bad', async () => {
      const { cfg, sign } = await setup();
      expect(await gateAccess(proxied({ 'X-Mesao-Proxy-Secret': 's3cret' }), env, cfg)).toEqual({
        ok: false,
        error: 'missing',
      });
      const tampered = (await sign('amigo@example.com')).replace(/\.[^.]+$/, '.aaaa');
      const bad = await gateAccess(
        proxied({ 'X-Mesao-Proxy-Secret': 's3cret', 'Cf-Access-Jwt-Assertion': tampered }),
        env,
        cfg,
      );
      expect(bad.ok).toBe(false);
    });

    it('refuses a valid JWT that skips the proxy secret', async () => {
      const { cfg, sign } = await setup();
      const token = await sign('amigo@example.com');
      expect(await gateAccess(proxied({ 'Cf-Access-Jwt-Assertion': token }), env, cfg)).toEqual({
        ok: false,
        error: 'proxy-secret',
      });
      const wrong = await gateAccess(
        proxied({ 'X-Mesao-Proxy-Secret': 'nope', 'Cf-Access-Jwt-Assertion': token }),
        env,
        cfg,
      );
      expect(wrong).toEqual({ ok: false, error: 'proxy-secret' });
    });

    it('still leaves health and WebSocket upgrades to their own auth', async () => {
      const { cfg } = await setup();
      expect(await gateAccess(new Request('https://edge.example/health'), env, cfg)).toEqual({
        ok: true,
        skipped: true,
      });
      const ws = await gateAccess(
        new Request('https://edge.example/rooms/abc?seat=0&token=t', { headers: { Upgrade: 'websocket' } }),
        env,
        cfg,
      );
      expect(ws).toEqual({ ok: true, skipped: true });
    });

    it('lets CI reach POST /release with the proxy secret and no Access JWT', async () => {
      const { cfg } = await setup();
      const release = new Request('https://edge.example/release', {
        method: 'POST',
        headers: { 'X-Mesao-Proxy-Secret': 's3cret' },
      });
      expect(await gateAccess(release, env, cfg)).toEqual({ ok: true });
      const bare = new Request('https://edge.example/release', { method: 'POST' });
      expect(await gateAccess(bare, env, cfg)).toEqual({ ok: false, error: 'proxy-secret' });
    });
  });

  it('refuses /rooms without a token when JWT is configured', async () => {
    const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
    const denied = await gateAccess(new Request('https://edge.example/rooms', { method: 'POST' }), env);
    expect(denied).toEqual({ ok: false, error: 'missing' });
    const health = await gateAccess(new Request('https://edge.example/health'), env);
    expect(health.ok).toBe(true);
  });
});
