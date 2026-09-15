/**
 * Same-origin proxy to Discord webhooks (Cloudflare Pages Functions).
 * `postWebhook` (apps/desktop/src/game/bugReport.ts) rewrites the configured
 * webhook URL to `/__discord_webhook/<id>/<token>` in the browser (same trick
 * as `pnpm dev`'s Vite proxy — Discord webhooks reject browser CORS). Without
 * this Function, Pages serves that path as a static asset, which only
 * accepts GET/HEAD, and a POST there returns an empty 405.
 *
 * Two copies, keep in sync:
 * - `functions/__discord_webhook/[[path]].ts` — Git Pages (root wrangler.toml)
 * - `apps/desktop/functions/__discord_webhook/[[path]].ts` — `wrangler pages deploy` from apps/desktop
 * Missing either → POST /__discord_webhook/... hits static assets and returns 405.
 */
type PagesContext = {
  request: Request;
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
  'cookie',
]);

export async function onRequest(context: PagesContext): Promise<Response> {
  const pathParams = context.params.path;
  const parts = Array.isArray(pathParams) ? pathParams : pathParams ? [pathParams] : [];
  const suffix = parts.join('/');
  const incoming = new URL(context.request.url);
  const target = `https://discord.com/api/webhooks/${suffix}${incoming.search}`;

  const headers = new Headers();
  for (const [k, v] of context.request.headers) {
    if (HOP_BY_HOP.has(k.toLowerCase())) continue;
    headers.set(k, v);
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

/** Explicit method bindings — some Pages setups only wire method-specific exports. */
export const onRequestPost = onRequest;
export const onRequestGet = onRequest;
export const onRequestOptions = onRequest;
