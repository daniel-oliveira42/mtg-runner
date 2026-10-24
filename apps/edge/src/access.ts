/**
 * HTTP gate (ADR-043): Pages Access (Google login + email allowlist) +
 * `/api/edge` `EDGE_PROXY_SECRET`; optional in-Worker JWT when
 * ACCESS_TEAM_DOMAIN + ACCESS_AUD are set (I3).
 *
 * The two checks are independent: a set secret must match, and a set JWT config
 * must verify. Access injects `Cf-Access-Jwt-Assertion` on Pages and the proxy
 * forwards it (never the cookie), so the verified email is the player's identity
 * for rate limits. The email is identity only — match authority is the seat token.
 *
 * WebSocket upgrades skip this gate. Browsers cannot send `X-Mesao-Proxy-Secret`
 * on `new WebSocket()`, and Access cookies are not on `*.workers.dev`. The Room
 * Durable Object authenticates the socket with seat + token. Never put hostname
 * Access on this Worker — that 403s the upgrade before we run.
 *
 * `POST /release` also skips the JWT: CI calls the Worker hostname directly and
 * has no Access session. The proxy secret still applies when set; the route's
 * own `RELEASE_SECRET` is what authorizes the announcement.
 *
 * Unset vars (wrangler local) skip HTTP verification too.
 */
export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Shared with Pages Function (`X-Mesao-Proxy-Secret`); required for HTTP when set. */
  EDGE_PROXY_SECRET?: string;
}

export interface AccessConfig {
  teamDomain: string;
  aud: string;
  now?: number;
  clockSkewSec?: number;
  fetchJwks?: (url: string) => Promise<Jwks>;
}

export interface Jwks {
  keys: (JsonWebKey & { kid?: string; alg?: string })[];
}

export type AccessOk = { ok: true; email?: string; skipped?: boolean };
export type AccessDenied = { ok: false; error: string };
export type AccessResult = AccessOk | AccessDenied;

const JWKS_TTL_MS = 60 * 60 * 1000;
let jwksCache: { url: string; exp: number; keys: Jwks['keys'] } | null = null;

export function accessConfigFromEnv(env: AccessEnv): AccessConfig | null {
  const team = env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  const aud = env.ACCESS_AUD?.trim();
  if (!team || !aud) return null;
  return { teamDomain: team, aud };
}

export function accessJwtFromRequest(request: Request): string | null {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header.trim();
  const cookie = request.headers.get('Cookie') ?? '';
  const match = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/i);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function jwksUrl(teamDomain: string): string {
  return `https://${teamDomain}/cdn-cgi/access/certs`;
}

export function issuerFor(teamDomain: string): string {
  return `https://${teamDomain}`;
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function jsonPart<T>(part: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(part))) as T;
  } catch {
    return null;
  }
}

function audList(aud: unknown): string[] {
  if (typeof aud === 'string') return [aud];
  if (Array.isArray(aud)) return aud.filter((a): a is string => typeof a === 'string');
  return [];
}

async function loadJwks(cfg: AccessConfig): Promise<Jwks['keys'] | null> {
  const url = jwksUrl(cfg.teamDomain);
  const now = cfg.now ?? Date.now();
  if (!cfg.fetchJwks && jwksCache && jwksCache.url === url && jwksCache.exp > now) {
    return jwksCache.keys;
  }
  try {
    const jwks = cfg.fetchJwks
      ? await cfg.fetchJwks(url)
      : ((await (await fetch(url)).json()) as Jwks);
    if (!Array.isArray(jwks.keys)) return null;
    if (!cfg.fetchJwks) jwksCache = { url, exp: now + JWKS_TTL_MS, keys: jwks.keys };
    return jwks.keys;
  } catch {
    return null;
  }
}

/** Exposed for tests that mutate the module-level JWKS cache. */
export function clearJwksCache(): void {
  jwksCache = null;
}

export async function verifyAccessJwt(token: string, cfg: AccessConfig): Promise<AccessResult> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, error: 'malformed' };
  const header = jsonPart<{ alg?: string; kid?: string; typ?: string }>(parts[0]!);
  const payload = jsonPart<{
    aud?: unknown;
    iss?: string;
    exp?: number;
    nbf?: number;
    email?: string;
  }>(parts[1]!);
  if (!header || !payload) return { ok: false, error: 'malformed' };
  if (header.alg !== 'RS256') return { ok: false, error: 'alg' };
  if (!header.kid) return { ok: false, error: 'kid' };

  const nowSec = Math.floor((cfg.now ?? Date.now()) / 1000);
  const skew = cfg.clockSkewSec ?? 60;
  if (typeof payload.exp !== 'number' || payload.exp + skew < nowSec) return { ok: false, error: 'exp' };
  if (typeof payload.nbf === 'number' && payload.nbf - skew > nowSec) return { ok: false, error: 'nbf' };
  if (payload.iss !== issuerFor(cfg.teamDomain)) return { ok: false, error: 'iss' };
  if (!audList(payload.aud).includes(cfg.aud)) return { ok: false, error: 'aud' };

  const keys = await loadJwks(cfg);
  if (!keys) return { ok: false, error: 'jwks' };
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk || jwk.kty !== 'RSA') return { ok: false, error: 'kid' };

  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256' },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    return { ok: false, error: 'jwks' };
  }

  const signature = b64urlToBytes(parts[2]!);
  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data);
  if (!ok) return { ok: false, error: 'sig' };
  return { ok: true, email: typeof payload.email === 'string' ? payload.email : undefined };
}

export function shouldGateAccess(method: string, pathname: string, upgrade?: string | null): boolean {
  if (method === 'OPTIONS') return false;
  // GET + Upgrade: websocket — Room seat token is the auth (browser cannot send the proxy secret).
  if (method === 'GET' && upgrade?.toLowerCase() === 'websocket') return false;
  return pathname !== '/' && pathname !== '/health';
}

export async function gateAccess(request: Request, env: AccessEnv, cfg = accessConfigFromEnv(env)): Promise<AccessResult> {
  const url = new URL(request.url);
  if (!shouldGateAccess(request.method, url.pathname, request.headers.get('Upgrade'))) {
    return { ok: true, skipped: true };
  }

  const proxySecret = env.EDGE_PROXY_SECRET?.trim();
  if (proxySecret) {
    // Secret configured but missing on request → refuse (do not leave /rooms open).
    const got = request.headers.get('X-Mesao-Proxy-Secret')?.trim();
    if (got !== proxySecret) return { ok: false, error: 'proxy-secret' };
  }

  // CI has proxy + RELEASE_SECRET, never a player JWT (see header comment).
  if (!cfg || url.pathname === '/release') {
    return proxySecret ? { ok: true } : { ok: true, skipped: true };
  }
  const token = accessJwtFromRequest(request);
  if (!token) return { ok: false, error: 'missing' };
  return verifyAccessJwt(token, cfg);
}
