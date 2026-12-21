/**
 * Edge entry: create rooms and proxy HTTP/WebSocket to a Room Durable Object.
 * HTTP auth: Pages Access (Google) + /api/edge proxy secret (ADR-043); optional
 * in-Worker JWT when ACCESS_TEAM_DOMAIN + ACCESS_AUD are set (V1.2.1 I3), read
 * from the header the proxy forwards. WebSocket upgrades skip that gate — Room
 * authenticates with seat token.
 * POST /rooms is rate-limited per verified Access email, else IP.
 */
import { gateAccess } from './access';
import { BetaHonors } from './betaHonors';
import { corsHeadersFor } from './cors';
import { DECK_RESOLVE_LIMIT, DECK_RESOLVE_WINDOW_MS, resolveDecklist, resolveResponse } from './decklist';
import { importDeckLink, importResponse } from './deckImport';
import { FEEDBACK_GLOBAL_LIMIT, FEEDBACK_GLOBAL_WINDOW_MS, FEEDBACK_LIMIT, FEEDBACK_WINDOW_MS, fileFeedback, parseFeedback, queueFeedback } from './feedback';
import { Limiter } from './limiter';
import { seatJoinUrl, wsOriginFromHttp } from './lobby';
import { edgeLog } from './log';
import { identityKind, rateLimitIdentity, ROOM_CREATE_GLOBAL_LIMIT, ROOM_CREATE_WINDOW_MS, type ConsumeResult } from './rateLimit';
import { announceRelease, checkReleaseSecret, parseRelease } from './release';
import { Room, type Env } from './room';

export { BetaHonors, Limiter, Room };

function corsHeaders(request: Request, env: Env): HeadersInit {
  return corsHeadersFor(request, env.CORS_ORIGINS);
}

function json(request: Request, env: Env, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) },
  });
}

function withCors(request: Request, env: Env, res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(request, env))) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

/** One named Limiter instance per bucket, each with its own window. */
async function allow(
  env: Env,
  bucket: string,
  key: string,
  limit?: number,
  windowMs?: number,
  now = Date.now(),
): Promise<ConsumeResult | { error: 'limiter' }> {
  try {
    const stub = env.LIMITER.get(env.LIMITER.idFromName(bucket));
    const res = await stub.fetch(
      new Request('https://limiter/consume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, now, limit, windowMs }),
      }),
    );
    if (!res.ok) return { error: 'limiter' };
    return (await res.json()) as ConsumeResult;
  } catch {
    return { error: 'limiter' };
  }
}

/** Does a claim body carry a decklist the room will resolve (same test as the room's)? */
function hasDecklist(body: string): boolean {
  try {
    const text = (JSON.parse(body) as { decklistText?: unknown } | null)?.decklistText;
    return typeof text === 'string' && text.trim().length > 0;
  } catch {
    return false;
  }
}

function limitedResponse(request: Request, env: Env, retryAfterMs: number): Response {
  return new Response(JSON.stringify({ error: 'rate limit', retryAfterMs }), {
    status: 429,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': String(Math.ceil(retryAfterMs / 1000)),
      ...corsHeaders(request, env),
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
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
      return json(request, env, { error: 'unauthorized' }, 401);
    }

    if ((request.method === 'GET' && url.pathname === '/beta-honors') ||
        (request.method === 'POST' && url.pathname === '/beta-honors/visit')) {
      // Unlike seat tokens or client-supplied names, a verified Access email identifies a person.
      if (!access.email) return json(request, env, { error: 'verified identity required' }, 401);
      if (!env.BETA_HONORS) return json(request, env, { error: 'beta honors unavailable' }, 503);
      let name: unknown;
      if (request.method === 'POST') {
        try { name = ((await request.json()) as { name?: unknown } | null)?.name; }
        catch { return json(request, env, { error: 'invalid json' }, 400); }
      }
      try {
        const stub = env.BETA_HONORS.get(env.BETA_HONORS.idFromName('founders'));
        const response = await stub.fetch(new Request('https://beta-honors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: access.email, name, visit: request.method === 'POST' }),
        }));
        const headers = new Headers(response.headers);
        for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
        headers.set('Cache-Control', 'private, no-store');
        return new Response(response.body, { status: response.status, headers });
      } catch {
        return json(request, env, { error: 'beta honors unavailable' }, 503);
      }
    }

    if (request.method === 'POST' && url.pathname === '/rooms') {
      const key = rateLimitIdentity(request, access.email);
      const limited = await allow(env, 'post-rooms', key);
      if ('error' in limited) {
        edgeLog('rooms.limiter-error', { status: 503, identityKind: identityKind(key) });
        return json(request, env, { error: 'rate limiter unavailable' }, 503);
      }
      if (!limited.ok) {
        edgeLog('rooms.limited', {
          status: 429,
          retryAfterMs: limited.retryAfterMs,
          identityKind: identityKind(key),
        });
        return limitedResponse(request, env, limited.retryAfterMs);
      }
      const global = await allow(env, 'post-rooms-global', 'all', ROOM_CREATE_GLOBAL_LIMIT, ROOM_CREATE_WINDOW_MS);
      if ('error' in global) {
        edgeLog('rooms.limiter-error', { status: 503, reason: 'global' });
        return json(request, env, { error: 'rate limiter unavailable' }, 503);
      }
      if (!global.ok) {
        edgeLog('rooms.limited', { status: 429, reason: 'global', retryAfterMs: global.retryAfterMs });
        return limitedResponse(request, env, global.retryAfterMs);
      }
      // A body's `seed` is ignored: the room rolls its own and never sends it.
      // Only the creator's rules (`play`, `firstPlayer`) go on to the room.
      let rules: { play?: unknown; firstPlayer?: unknown } = {};
      try {
        const body = (await request.json()) as { play?: unknown; firstPlayer?: unknown } | null;
        rules = { play: body?.play, firstPlayer: body?.firstPlayer };
      } catch {
        /* no body: the room's defaults */
      }
      const id = env.ROOMS.newUniqueId();
      const stub = env.ROOMS.get(id);
      const init = await stub.fetch(
        new Request('https://room/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(rules),
        }),
      );
      if (!init.ok) {
        const err = await init.text();
        return json(request, env, { error: err || 'failed to create room' }, init.status);
      }
      const created = (await init.json()) as {
        lobbyToken: string;
        phase: string;
        botSeats: number[];
        labels: string[];
      };
      const roomId = id.toString();
      edgeLog('rooms.created', { roomId, phase: created.phase });
      return json(request, env, {
        roomId,
        lobbyToken: created.lobbyToken,
        phase: created.phase,
        botSeats: created.botSeats,
        labels: created.labels,
        lobbyUrl: `${origin}/rooms/${roomId}?lobby=${created.lobbyToken}`,
      });
    }

    if (request.method === 'POST' && url.pathname === '/feedback') {
      const triage = env.DISCORD_TRIAGE_CHANNEL_ID;
      const bot = env.DISCORD_BOT_TOKEN;
      const configured = triage !== undefined
        ? bot && /^\d+$/.test(triage) && triage !== env.DISCORD_FORUM_CHANNEL_ID && triage !== env.DISCORD_NOVIDADES_CHANNEL_ID
        : env.GITHUB_TOKEN && env.GITHUB_REPO;
      if (!configured) {
        edgeLog('feedback.unconfigured', { status: 501 });
        return json(request, env, { error: 'feedback não configurado' }, 501);
      }
      const key = rateLimitIdentity(request, access.email);
      const limited = await allow(env, 'post-feedback', key, triage ? 3 : FEEDBACK_LIMIT, FEEDBACK_WINDOW_MS);
      if ('error' in limited) {
        edgeLog('feedback.limiter-error', { status: 503, identityKind: identityKind(key) });
        return json(request, env, { error: 'rate limiter unavailable' }, 503);
      }
      if (!limited.ok) {
        edgeLog('feedback.limited', {
          status: 429,
          retryAfterMs: limited.retryAfterMs,
          identityKind: identityKind(key),
        });
        return limitedResponse(request, env, limited.retryAfterMs);
      }
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        return json(request, env, { error: 'corpo inválido' }, 400);
      }
      const parsed = parseFeedback(raw);
      if ('error' in parsed) {
        edgeLog('feedback.rejected', { status: 400, reason: parsed.error });
        return json(request, env, { error: parsed.error }, 400);
      }
      const global = await allow(env, 'post-feedback-global', 'all', FEEDBACK_GLOBAL_LIMIT, FEEDBACK_GLOBAL_WINDOW_MS);
      if ('error' in global) {
        edgeLog('feedback.limiter-error', { status: 503, reason: 'global' });
        return json(request, env, { error: 'rate limiter unavailable' }, 503);
      }
      if (!global.ok) {
        edgeLog('feedback.limited', { status: 429, reason: 'global', retryAfterMs: global.retryAfterMs });
        return limitedResponse(request, env, global.retryAfterMs);
      }
      try {
        if (triage && bot) {
          const queued = await queueFeedback(triage, bot, parsed);
          edgeLog('feedback.queued', { ok: true });
          return json(request, env, queued);
        }
        const filed = await fileFeedback(env, parsed);
        // Never log title/body/summary — free text can quote a hand.
        edgeLog('feedback.filed', { ok: true, issue: filed.issueNumber });
        return json(request, env, filed);
      } catch (e) {
        edgeLog('feedback.failed', {
          status: 502,
          error: e instanceof Error ? e.message : 'erro',
        });
        return json(request, env, { error: 'não deu pra registrar o relato' }, 502);
      }
    }

    if (request.method === 'POST' && url.pathname === '/decks/resolve') {
      const key = rateLimitIdentity(request, access.email);
      const limited = await allow(env, 'post-decks-resolve', key, DECK_RESOLVE_LIMIT, DECK_RESOLVE_WINDOW_MS);
      if ('error' in limited) {
        edgeLog('decks.limiter-error', { status: 503, identityKind: identityKind(key) });
        return json(request, env, { error: 'rate limiter unavailable' }, 503);
      }
      if (!limited.ok) return limitedResponse(request, env, limited.retryAfterMs);
      let text = '';
      try {
        const body = (await request.json()) as { decklistText?: unknown };
        if (typeof body.decklistText === 'string') text = body.decklistText;
      } catch {
        return json(request, env, { error: 'corpo inválido' }, 400);
      }
      const { status, body } = resolveResponse(await resolveDecklist(env.CARDS_DB, text));
      edgeLog('decks.resolved', { status });
      return json(request, env, body, status);
    }

    if (request.method === 'POST' && url.pathname === '/decks/import') {
      const key = rateLimitIdentity(request, access.email);
      const limited = await allow(env, 'post-decks-import', key, DECK_RESOLVE_LIMIT, DECK_RESOLVE_WINDOW_MS);
      if ('error' in limited) {
        edgeLog('decks.limiter-error', { status: 503, identityKind: identityKind(key) });
        return json(request, env, { error: 'rate limiter unavailable' }, 503);
      }
      if (!limited.ok) return limitedResponse(request, env, limited.retryAfterMs);
      let link = '';
      try {
        const body = (await request.json()) as { url?: unknown };
        if (typeof body.url === 'string') link = body.url.slice(0, 2048);
      } catch {
        return json(request, env, { error: 'corpo inválido' }, 400);
      }
      const result = await importDeckLink(link);
      const { status, body } = importResponse(result);
      edgeLog('decks.imported', { status, ...(result.ok ? {} : { reason: result.error }) });
      return json(request, env, body, status);
    }

    if (request.method === 'POST' && url.pathname === '/release') {
      // CI calls this straight on the Worker. The Pages proxy adds the proxy
      // secret for any browser behind Access, and marks what it forwards — a
      // player must not post to #novidades. The marker is only a first cut:
      // older proxy deployments never add it, so CI's own secret is what
      // authorizes the route.
      if (request.headers.get('X-Mesao-Via') === 'pages') return json(request, env, { error: 'not found' }, 404);
      const release = await checkReleaseSecret(request, env);
      if (!release.ok) {
        edgeLog('release.denied', { status: 401, reason: release.error });
        return json(request, env, { error: 'unauthorized' }, 401);
      }
      if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
        edgeLog('release.unconfigured', { status: 501 });
        return json(request, env, { error: 'release não configurado' }, 501);
      }
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        return json(request, env, { error: 'corpo inválido' }, 400);
      }
      const parsed = parseRelease(raw);
      if ('error' in parsed) {
        edgeLog('release.rejected', { status: 400, reason: parsed.error });
        return json(request, env, { error: parsed.error }, 400);
      }
      try {
        const result = await announceRelease(env, parsed);
        edgeLog('release.announced', { ok: true, version: parsed.version, closed: result.closed.length });
        return json(request, env, result);
      } catch (e) {
        edgeLog('release.failed', { status: 502, error: e instanceof Error ? e.message : 'erro' });
        return json(request, env, { error: 'não deu pra anunciar' }, 502);
      }
    }

    const roomMatch = url.pathname.match(/^\/rooms\/([^/]+)(?:\/(claim|start|art|next))?$/);
    if (roomMatch) {
      const roomId = roomMatch[1]!;
      const action = roomMatch[2];
      let id: DurableObjectId;
      try {
        id = env.ROOMS.idFromString(roomId);
      } catch {
        return json(request, env, { error: 'invalid room id' }, 400);
      }
      const stub = env.ROOMS.get(id);

      if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        return stub.fetch(request);
      }

      if (action === 'claim' && request.method === 'POST') {
        const text = await request.text();
        // A pasted decklist resolves against D1 inside the room, the same work
        // as POST /decks/resolve — so it spends the same budget.
        if (hasDecklist(text)) {
          const key = rateLimitIdentity(request, access.email);
          const limited = await allow(env, 'post-decks-resolve', key, DECK_RESOLVE_LIMIT, DECK_RESOLVE_WINDOW_MS);
          if ('error' in limited) {
            edgeLog('decks.limiter-error', { status: 503, identityKind: identityKind(key) });
            return json(request, env, { error: 'rate limiter unavailable' }, 503);
          }
          if (!limited.ok) return limitedResponse(request, env, limited.retryAfterMs);
        }
        const res = await stub.fetch(
          new Request('https://room/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: text,
          }),
        );
        if (!res.ok) return withCors(request, env, res);
        const claimed = (await res.json()) as { seat: number; token: string; phase: string };
        return json(request, env, {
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
        return withCors(request, env, res);
      }

      if (action === 'next' && request.method === 'POST') {
        const res = await stub.fetch(
          new Request('https://room/next', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: await request.text(),
          }),
        );
        return withCors(request, env, res);
      }

      if (action === 'art' && request.method === 'GET') {
        const res = await stub.fetch(new Request(`https://room/art${url.search}`));
        return withCors(request, env, res);
      }

      if (!action && request.method === 'GET') {
        const res = await stub.fetch(new Request(`https://room/lobby${url.search}`));
        return withCors(request, env, res);
      }
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      const accept = request.headers.get('Accept') ?? '';
      if (accept.includes('text/html')) {
        return new Response(
          `<!doctype html><meta charset=utf-8><title>Mesão edge</title>
           <body style="font-family:system-ui;max-width:36rem;margin:2rem auto;padding:0 1rem">
           <h1>Mesão edge</h1>
           <p>Worker OK — HTTP autenticado pelo proxy do Pages (<code>EDGE_PROXY_SECRET</code>); WS por token de assento.</p>
           <p><code>POST /rooms</code> abre a sala de espera; <code>POST /rooms/:id/start</code> sobe a partida (vazios viram bot).</p>
           </body>`,
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...corsHeaders(request, env) } },
        );
      }
      return json(request, env, { ok: true, service: 'mtg-runner-edge' });
    }

    return json(request, env, { error: 'not found' }, 404);
  },
} satisfies ExportedHandler<Env>;
