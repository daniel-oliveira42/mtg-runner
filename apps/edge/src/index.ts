/**
 * Edge entry: create rooms and proxy HTTP/WebSocket to a Room Durable Object.
 * Auth: Cloudflare Access on the public hostname (ADR-043) plus optional
 * in-Worker JWT when ACCESS_TEAM_DOMAIN + ACCESS_AUD are set (V1.2.1 I3).
 * POST /rooms is rate-limited per Access email / IP.
 */
import { gateAccess } from './access';
import { Limiter } from './limiter';
import { seatJoinUrl, wsOriginFromHttp } from './lobby';
import { edgeLog } from './log';
import { identityKind, rateLimitIdentity, type ConsumeResult } from './rateLimit';
import { Room, type Env } from './room';

export { Limiter, Room };

function corsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get('Origin');
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (origin) {
    base['Access-Control-Allow-Origin'] = origin;
    base['Access-Control-Allow-Credentials'] = 'true';
    base.Vary = 'Origin';
  } else {
    base['Access-Control-Allow-Origin'] = '*';
  }
  return base;
}

function json(request: Request, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
  });
}

function withCors(request: Request, res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(request))) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

async function allowRoomCreate(env: Env, key: string, now = Date.now()): Promise<ConsumeResult | { error: 'limiter' }> {
  try {
    const stub = env.LIMITER.get(env.LIMITER.idFromName('post-rooms'));
    const res = await stub.fetch(
      new Request('https://limiter/consume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, now }),
      }),
    );
    if (!res.ok) return { error: 'limiter' };
    return (await res.json()) as ConsumeResult;
  } catch {
    return { error: 'limiter' };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const origin = `${url.protocol}//${url.host}`;
    const wsOrigin = wsOriginFromHttp(url.protocol, url.host);

    const access = await gateAccess(request, env);
    if (!access.ok) {
      edgeLog('access.denied', {
        status: 401,
        reason: access.error,
        method: request.method,
        path: url.pathname,
      });
      return json(request, { error: 'unauthorized' }, 401);
    }

    if (request.method === 'POST' && url.pathname === '/rooms') {
      const key = rateLimitIdentity(request, access.email);
      const limited = await allowRoomCreate(env, key);
      if ('error' in limited) {
        edgeLog('rooms.limiter-error', { status: 503, identityKind: identityKind(key) });
        return json(request, { error: 'rate limiter unavailable' }, 503);
      }
      if (!limited.ok) {
        const retryAfter = Math.ceil(limited.retryAfterMs / 1000);
        edgeLog('rooms.limited', {
          status: 429,
          retryAfterMs: limited.retryAfterMs,
          identityKind: identityKind(key),
        });
        return new Response(JSON.stringify({ error: 'rate limit', retryAfterMs: limited.retryAfterMs }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(retryAfter),
            ...corsHeaders(request),
          },
        });
      }
      let body: { seed?: number } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        /* empty body is fine */
      }
      const id = env.ROOMS.newUniqueId();
      const stub = env.ROOMS.get(id);
      const init = await stub.fetch(
        new Request('https://room/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
      if (!init.ok) {
        const err = await init.text();
        return json(request, { error: err || 'failed to create room' }, init.status);
      }
      const created = (await init.json()) as {
        seed: number;
        lobbyToken: string;
        phase: string;
        botSeats: number[];
        labels: string[];
        seats: { seat: number; token: string }[];
      };
      const roomId = id.toString();
      edgeLog('rooms.created', { roomId, seed: created.seed, phase: created.phase });
      return json(request, {
        roomId,
        seed: created.seed,
        lobbyToken: created.lobbyToken,
        phase: created.phase,
        botSeats: created.botSeats,
        labels: created.labels,
        lobbyUrl: `${origin}/rooms/${roomId}?lobby=${created.lobbyToken}`,
        seats: created.seats.map((s) => ({
          seat: s.seat,
          token: s.token,
          url: seatJoinUrl(wsOrigin, roomId, s.seat, s.token),
        })),
      });
    }

    const roomMatch = url.pathname.match(/^\/rooms\/([^/]+)(?:\/(claim|start))?$/);
    if (roomMatch) {
      const roomId = roomMatch[1]!;
      const action = roomMatch[2];
      let id: DurableObjectId;
      try {
        id = env.ROOMS.idFromString(roomId);
      } catch {
        return json(request, { error: 'invalid room id' }, 400);
      }
      const stub = env.ROOMS.get(id);

      if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        return stub.fetch(request);
      }

      if (action === 'claim' && request.method === 'POST') {
        const res = await stub.fetch(
          new Request('https://room/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: await request.text(),
          }),
        );
        if (!res.ok) return withCors(request, res);
        const claimed = (await res.json()) as { seat: number; token: string; phase: string };
        return json(request, {
          ...claimed,
          url: seatJoinUrl(wsOrigin, roomId, claimed.seat, claimed.token),
        });
      }

      if (action === 'start' && request.method === 'POST') {
        const res = await stub.fetch(
          new Request('https://room/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: await request.text(),
          }),
        );
        return withCors(request, res);
      }

      if (!action && request.method === 'GET') {
        const res = await stub.fetch(new Request(`https://room/lobby${url.search}`));
        return withCors(request, res);
      }
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      const accept = request.headers.get('Accept') ?? '';
      if (accept.includes('text/html')) {
        return new Response(
          `<!doctype html><meta charset=utf-8><title>mtg-runner edge</title>
           <body style="font-family:system-ui;max-width:36rem;margin:2rem auto;padding:0 1rem">
           <h1>mtg-runner edge</h1>
           <p>Access OK — pode voltar ao cliente e criar/entrar numa sala.</p>
           <p><code>POST /rooms</code> abre a sala de espera; <code>POST /rooms/:id/start</code> sobe a partida (vazios viram bot).</p>
           </body>`,
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...corsHeaders(request) } },
        );
      }
      return json(request, { ok: true, service: 'mtg-runner-edge' });
    }

    return json(request, { error: 'not found' }, 404);
  },
} satisfies ExportedHandler<Env>;
