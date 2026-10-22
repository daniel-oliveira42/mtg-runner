import { describe, expect, it } from 'vitest';
import { ACCESS_IDENTITY_URL, readAccessEmail } from '../src/game/accessIdentity';

function answer(res: Response | Error) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (res instanceof Error) throw res;
    return res;
  };
  return { calls, fetchFn };
}

describe('Access identity', () => {
  it('reads the email Access signed in with, same-origin, without following a login redirect', async () => {
    const { calls, fetchFn } = answer(
      new Response(JSON.stringify({ email: 'amigo@gmail.com', idp: { type: 'google' } }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(await readAccessEmail(fetchFn)).toBe('amigo@gmail.com');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ACCESS_IDENTITY_URL);
    expect(calls[0]!.init?.redirect).toBe('manual');
    expect(calls[0]!.init?.credentials).toBe('same-origin');
  });

  it('is nobody off Access: SPA HTML, an error status, a network failure or no email', async () => {
    const html = answer(new Response('<!doctype html><title>Mesão</title>', { headers: { 'Content-Type': 'text/html' } }));
    expect(await readAccessEmail(html.fetchFn)).toBeNull();
    expect(await readAccessEmail(answer(new Response('', { status: 401 })).fetchFn)).toBeNull();
    expect(await readAccessEmail(answer(new TypeError('Failed to fetch')).fetchFn)).toBeNull();
    expect(await readAccessEmail(answer(new Response(JSON.stringify({ email: '' }))).fetchFn)).toBeNull();
  });
});
