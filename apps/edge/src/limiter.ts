/**
 * Named Durable Object wrapping the sliding-window limiter (V1.2.1 I3).
 * One instance per bucket serializes its route across isolates:
 * `idFromName('post-rooms')` for POST /rooms, `'post-feedback'` for POST /feedback.
 * Each instance owns its storage, so the caller's window/limit apply throughout.
 */
import { consume, ROOM_CREATE_LIMIT, ROOM_CREATE_WINDOW_MS, type ConsumeResult } from './rateLimit';

const MAX_KEYS = 2_000;

export class Limiter implements DurableObject {
  constructor(private readonly ctx: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response('method', { status: 405 });
    let body: { key?: string; now?: number; limit?: number; windowMs?: number } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ error: 'invalid json' }, { status: 400 });
    }
    const key = body.key?.trim();
    if (!key) return Response.json({ error: 'key required' }, { status: 400 });
    const now = Number.isFinite(body.now) ? Number(body.now) : Date.now();
    const limit = Number.isFinite(body.limit) ? Number(body.limit) : ROOM_CREATE_LIMIT;
    const windowMs = Number.isFinite(body.windowMs) ? Number(body.windowMs) : ROOM_CREATE_WINDOW_MS;

    const buckets = (await this.ctx.storage.get<Record<string, number[]>>('buckets')) ?? {};
    const result: ConsumeResult = consume(buckets[key] ?? [], now, limit, windowMs);
    if (result.ok || result.stamps.length > 0) buckets[key] = result.stamps;
    else delete buckets[key];
    pruneBuckets(buckets, now, windowMs);
    await this.ctx.storage.put('buckets', buckets);
    return Response.json(result);
  }
}

function pruneBuckets(buckets: Record<string, number[]>, now: number, windowMs: number): void {
  for (const [k, stamps] of Object.entries(buckets)) {
    const fresh = stamps.filter((t) => now - t < windowMs);
    if (fresh.length === 0) delete buckets[k];
    else buckets[k] = fresh;
  }
  const keys = Object.keys(buckets);
  if (keys.length <= MAX_KEYS) return;
  const ranked = keys
    .map((k) => ({ k, last: Math.max(...(buckets[k] ?? [0])) }))
    .sort((a, b) => a.last - b.last);
  for (const row of ranked.slice(0, keys.length - MAX_KEYS)) delete buckets[row.k];
}

export { ROOM_CREATE_LIMIT, ROOM_CREATE_WINDOW_MS };
