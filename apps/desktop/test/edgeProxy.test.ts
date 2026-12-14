import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as desktopProxy } from '../functions/api/edge/[[path]]';
import { onRequest as rootProxy } from '../../../functions/api/edge/[[path]]';

// Exercise both Pages deployment entry points.
describe.each([
  ['root', rootProxy],
  ['apps/desktop', desktopProxy],
])('Pages /api/edge proxy (%s)', (_name, onRequest) => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns service unavailable when this deployment has no Worker configured', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const res = await onRequest({
      request: new Request('https://preview.example/api/edge/health'),
      env: {},
      params: { path: ['health'] },
    });
    expect(res.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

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

  describe('writes only from the app’s own origin (the Access cookie is ambient)', () => {
    const env = { EDGE_URL: 'https://edge.example.workers.dev', EDGE_PROXY_SECRET: 's3cret' };
    const call = (url: string, method: string, headers: Record<string, string>) =>
      onRequest({
        request: new Request(url, { method, headers, ...(method === 'GET' ? {} : { body: '{}' }) }),
        env,
        params: { path: ['rooms'] },
      });

    it.each([
      ['a foreign Origin', { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' }],
      ['a foreign Origin without fetch metadata', { Origin: 'https://evil.example' }],
      ['a sibling preview’s Origin', { Origin: 'https://abc123.mtg-runner.pages.dev', 'Sec-Fetch-Site': 'same-site' }],
      ['an opaque Origin', { Origin: 'null' }],
      ['a cross-site fetch without Origin', { 'Sec-Fetch-Site': 'cross-site' }],
      ['a same-site fetch without Origin', { 'Sec-Fetch-Site': 'same-site' }],
      ['the right Origin but cross-site metadata', { Origin: 'https://mtg-runner.pages.dev', 'Sec-Fetch-Site': 'cross-site' }],
    ])('refuses a POST with %s, without reaching the Worker', async (_what, headers) => {
      const upstream = vi.fn(async () => new Response('{}'));
      vi.stubGlobal('fetch', upstream);
      const res = await call('https://mtg-runner.pages.dev/api/edge/rooms', 'POST', {
        'Content-Type': 'text/plain',
        ...headers,
      });
      expect(res.status).toBe(403);
      expect(upstream).not.toHaveBeenCalled();
    });

    it.each([
      ['the published app', 'https://mtg-runner.pages.dev'],
      ['a hash preview, on its own origin', 'https://abc123.mtg-runner.pages.dev'],
    ])('forwards a same-origin POST from %s', async (_what, origin) => {
      const upstream = vi.fn(async () => new Response('{}', { status: 201 }));
      vi.stubGlobal('fetch', upstream);
      const res = await call(`${origin}/api/edge/rooms`, 'POST', {
        'Content-Type': 'application/json',
        Origin: origin,
        'Sec-Fetch-Site': 'same-origin',
      });
      expect(res.status).toBe(201);
      expect(upstream).toHaveBeenCalledOnce();
    });

    it('forwards a same-origin POST that carries only fetch metadata', async () => {
      const upstream = vi.fn(async () => new Response('{}'));
      vi.stubGlobal('fetch', upstream);
      const res = await call('https://mtg-runner.pages.dev/api/edge/rooms', 'POST', { 'Sec-Fetch-Site': 'same-origin' });
      expect(res.status).toBe(200);
      expect(upstream).toHaveBeenCalledOnce();
    });

    it('forwards a POST with neither header: not a browser, so no ambient cookie', async () => {
      const upstream = vi.fn(async () => new Response('{}'));
      vi.stubGlobal('fetch', upstream);
      const res = await call('https://mtg-runner.pages.dev/api/edge/rooms', 'POST', { 'Content-Type': 'application/json' });
      expect(res.status).toBe(200);
      expect(upstream).toHaveBeenCalledOnce();
    });

    it('leaves reads alone, wherever they come from', async () => {
      const upstream = vi.fn(async () => new Response('{}'));
      vi.stubGlobal('fetch', upstream);
      const res = await call('https://mtg-runner.pages.dev/api/edge/rooms', 'GET', {
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
      });
      expect(res.status).toBe(200);
      expect(upstream).toHaveBeenCalledOnce();
    });
  });
});
