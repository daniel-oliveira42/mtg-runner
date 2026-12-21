/**
 * Sliding-window limiter for POST /rooms (V1.2.1 I3). Pure so tests don't need
 * a Durable Object: the Limiter DO is just storage around `consume`.
 *
 * Identity is Access email when the JWT was verified, otherwise CF-Connecting-IP.
 * 5 rooms / 15 min is plenty for a pod retrying create, tight enough that a
 * stolen cookie can't scrape the Free-tier DO quota.
 */
export const ROOM_CREATE_LIMIT = 5;
export const ROOM_CREATE_WINDOW_MS = 15 * 60 * 1000;
export const ROOM_CREATE_GLOBAL_LIMIT = 60;

export type ConsumeOk = { ok: true; stamps: number[] };
export type ConsumeDenied = { ok: false; stamps: number[]; retryAfterMs: number };
export type ConsumeResult = ConsumeOk | ConsumeDenied;

export function consume(
  stamps: readonly number[],
  now: number,
  limit = ROOM_CREATE_LIMIT,
  windowMs = ROOM_CREATE_WINDOW_MS,
): ConsumeResult {
  const fresh = stamps.filter((t) => now - t < windowMs);
  if (fresh.length >= limit) {
    const oldest = Math.min(...fresh);
    return { ok: false, stamps: fresh, retryAfterMs: Math.max(1, oldest + windowMs - now) };
  }
  return { ok: true, stamps: [...fresh, now] };
}

/** Stable key for the limiter. Never log this verbatim — it can be an IP. */
export function rateLimitIdentity(request: Request, email?: string): string {
  if (email) return `email:${email.toLowerCase()}`;
  const forwarded = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  const ip = request.headers.get('CF-Connecting-IP') ?? forwarded ?? 'local';
  return `ip:${ip}`;
}

export function identityKind(key: string): 'email' | 'ip' {
  return key.startsWith('email:') ? 'email' : 'ip';
}
