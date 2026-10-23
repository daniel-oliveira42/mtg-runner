/**
 * Same-origin HTTP proxy to the edge Worker (Cloudflare Pages Functions).
 * Avoids cross-site Access cookies between `*.pages.dev` and `*.workers.dev`
 * (browser reports those failures as CORS). WebSocket still uses VITE_EDGE_URL.
 *
 * Two copies, keep in sync:
 * - `functions/api/edge/[[path]].ts` — Git Pages (root wrangler.toml)
 * - `apps/desktop/functions/api/edge/[[path]].ts` — `wrangler pages deploy` from apps/desktop
 * Missing either → POST /api/edge/rooms hits static assets and returns 405.
 */
type Env = {
  EDGE_URL: string;
  EDGE_PROXY_SECRET?: string;
  CF_ACCESS_CLIENT_ID?: string;
  CF_ACCESS_CLIENT_SECRET?: string;
};

type PagesContext = {
  request: Request;
  env: Env;
  params: { path?: string | string[] };
};

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'cf-connecting-ip',
  'cf-ray',
  'content-length',
]);

/** Worker routes no browser asks for: `release` is CI's, called on the Worker itself. */
const NOT_PROXIED = new Set(['release']);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The Access cookie rides along on any request to this origin and the proxy
 * adds the secret, so a form POST from another site would act as the
 * logged-in player (CSRF). The app only ever calls `/api/edge` on its own
 * origin: refuse a write whose `Origin` is another one (or `null`) or whose
 * `Sec-Fetch-Site` is not `same-origin`. Current browsers send at least one of
 * them on every POST; a request with neither is not a browser's.
 */
function sameOriginWrite(request: Request, incoming: URL): boolean {
  if (SAFE_METHODS.has(request.method)) return true;
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== incoming.origin) return false;
  const site = request.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin') return false;
  return true;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  // Prefer env (Pages [vars] / secrets); fall back so mis-bound previews still work.
  const edgeBase = (
    context.env.EDGE_URL ||
    'https://mtg-runner-edge.dazible-xd.workers.dev'
  ).replace(/\/$/, '');

  const pathParams = context.params.path;
  const parts = Array.isArray(pathParams) ? pathParams : pathParams ? [pathParams] : [];
  const suffix = parts.join('/');
  if (NOT_PROXIED.has(parts[0] ?? '')) return new Response('not found', { status: 404 });
  const incoming = new URL(context.request.url);
  if (!sameOriginWrite(context.request, incoming)) return new Response('forbidden', { status: 403 });
  const target = `${edgeBase}/${suffix}${incoming.search}`;

  const headers = new Headers();
  for (const [k, v] of context.request.headers) {
    if (HOP_BY_HOP.has(k.toLowerCase())) continue;
    if (k.toLowerCase() === 'cookie') continue;
    headers.set(k, v);
  }
  const secret = context.env.EDGE_PROXY_SECRET?.trim();
  if (secret) headers.set('X-Mesao-Proxy-Secret', secret);
  // The Worker tells a browser's request from CI's by this; set last, so the browser can't.
  headers.set('X-Mesao-Via', 'pages');
  const id = context.env.CF_ACCESS_CLIENT_ID?.trim();
  const sec = context.env.CF_ACCESS_CLIENT_SECRET?.trim();
  if (id && sec) {
    headers.set('CF-Access-Client-Id', id);
    headers.set('CF-Access-Client-Secret', sec);
  }

  const method = context.request.method;
  const upstream = await fetch(target, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : context.request.body,
    redirect: 'manual',
  });
  const out = new Headers(upstream.headers);
  out.delete('set-cookie');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

/** Explicit POST binding — some Pages setups only wire method-specific exports. */
export const onRequestPost = onRequest;
export const onRequestGet = onRequest;
export const onRequestOptions = onRequest;
