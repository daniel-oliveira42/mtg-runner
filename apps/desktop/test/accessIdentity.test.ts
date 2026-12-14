import { describe, expect, it } from 'vitest';
import { ACCESS_IDENTITY_URL, identityInitial, readAccessIdentity } from '../src/game/accessIdentity';

function answer(res: Response | Error) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (res instanceof Error) throw res;
    return res;
  };
  return { calls, fetchFn };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

describe('Access identity', () => {
  it('reads who Access signed in, same-origin, without following a login redirect', async () => {
    const { calls, fetchFn } = answer(json({ email: 'amigo@example.com', name: 'Ana Amiga', idp: { type: 'google' } }));
    expect(await readAccessIdentity(fetchFn)).toEqual({ email: 'amigo@example.com', name: 'Ana Amiga', provider: 'google' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ACCESS_IDENTITY_URL);
    expect(calls[0]!.init?.redirect).toBe('manual');
    expect(calls[0]!.init?.credentials).toBe('same-origin');
  });

  it('keeps just the email when the provider sends no name', async () => {
    const id = await readAccessIdentity(answer(json({ email: 'outro@example.com', name: '  ' })).fetchFn);
    expect(id).toEqual({ email: 'outro@example.com', name: undefined, provider: undefined });
    expect(identityInitial(id!)).toBe('O');
    expect(identityInitial({ email: 'x@y.z', name: 'ana' })).toBe('A');
  });

  it('reads an HTTPS photo from the profile or forwarded OIDC fields', async () => {
    const picture = 'https://lh3.googleusercontent.com/a/profile';
    for (const photo of [{ picture }, { oidc_fields: { picture } }]) {
      expect(await readAccessIdentity(answer(json({ email: 'ana@example.com', ...photo })).fetchFn))
        .toMatchObject({ picture });
    }
  });

  it('ignores malformed, insecure or credential-bearing photos without losing the identity', async () => {
    for (const picture of ['javascript:alert(1)', 'data:image/png;base64,a', 'http://example.com/a', '/photo', 'https://user:pass@example.com/a', 42]) {
      const identity = await readAccessIdentity(answer(json({ email: 'ana@example.com', picture })).fetchFn);
      expect(identity?.email).toBe('ana@example.com');
      expect(identity?.picture).toBeUndefined();
    }
  });

  it('is nobody off Access: SPA HTML, an error status, a network failure or no email', async () => {
    const html = answer(new Response('<!doctype html><title>Mesão</title>', { headers: { 'Content-Type': 'text/html' } }));
    expect(await readAccessIdentity(html.fetchFn)).toBeNull();
    expect(await readAccessIdentity(answer(new Response('', { status: 401 })).fetchFn)).toBeNull();
    expect(await readAccessIdentity(answer(new TypeError('Failed to fetch')).fetchFn)).toBeNull();
    expect(await readAccessIdentity(answer(json({ email: '' })).fetchFn)).toBeNull();
  });
});
