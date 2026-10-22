import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as desktopProxy } from '../functions/api/edge/[[path]]';
import { onRequest as rootProxy } from '../../../functions/api/edge/[[path]]';

// Two copies of the Pages Function ship (Git Pages and `wrangler pages deploy`).
describe.each([
  ['root', rootProxy],
  ['apps/desktop', desktopProxy],
])('Pages /api/edge proxy (%s)', (_name, onRequest) => {
  afterEach(() => vi.unstubAllGlobals());

  it('forwards the Access JWT and the proxy secret, never the Access cookie', async () => {
    let sent: Request | null = null;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent = new Request(url, init);
      return new Response('{}', { status: 200, headers: { 'Set-Cookie': 'x=1', 'Content-Type': 'application/json' } });
    });

    const res = await onRequest({
      request: new Request('https://mtg-runner.pages.dev/api/edge/rooms', {
        method: 'POST',
        headers: {
          Cookie: 'CF_Authorization=cookie.jwt.value; other=1',
          'Cf-Access-Jwt-Assertion': 'header.jwt.value',
        },
      }),
      env: { EDGE_URL: 'https://edge.example.workers.dev/', EDGE_PROXY_SECRET: 's3cret' },
      params: { path: ['rooms'] },
    });

    expect(sent).not.toBeNull();
    const req = sent as unknown as Request;
    expect(req.url).toBe('https://edge.example.workers.dev/rooms');
    expect(req.headers.get('Cookie')).toBeNull();
    expect(req.headers.get('Cf-Access-Jwt-Assertion')).toBe('header.jwt.value');
    expect(req.headers.get('X-Mesao-Proxy-Secret')).toBe('s3cret');
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('marks what it forwards as coming from the browser, whatever the browser sent', async () => {
    let sent: Request | null = null;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent = new Request(url, init);
      return new Response('{}');
    });
    await onRequest({
      request: new Request('https://mtg-runner.pages.dev/api/edge/rooms', { method: 'POST', headers: { 'X-Mesao-Via': 'ci' } }),
      env: { EDGE_URL: 'https://edge.example.workers.dev', EDGE_PROXY_SECRET: 's3cret' },
      params: { path: ['rooms'] },
    });
    expect((sent as unknown as Request).headers.get('X-Mesao-Via')).toBe('pages');
  });

  it('does not carry /release: only CI announces, straight to the Worker', async () => {
    const upstream = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', upstream);
    const res = await onRequest({
      request: new Request('https://mtg-runner.pages.dev/api/edge/release', { method: 'POST', body: '{}' }),
      env: { EDGE_URL: 'https://edge.example.workers.dev', EDGE_PROXY_SECRET: 's3cret' },
      params: { path: ['release'] },
    });
    expect(res.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
