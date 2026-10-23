import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactStarter, VOTE_EMOJI, type VoteEnv } from '../src/votes';

const env: VoteEnv = { DISCORD_BOT_TOKEN: 'bot_test' };

interface Call {
  url: string;
  method: string;
  body: unknown;
}

type Route = { when: (url: string, method: string) => boolean; res: Response | Error };

/** Routes by an ordered list of predicates, first match wins; defaults to an empty 200. */
function mockFetch(routes: Route[]): Call[] {
  const calls: Call[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    const hit = routes.find((r) => r.when(url, method));
    if (!hit) return new Response('{}', { status: 200 });
    if (hit.res instanceof Error) throw hit.res;
    return hit.res.clone();
  });
  vi.stubGlobal('fetch', spy);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('reactStarter', () => {
  it('reacts to the starter message with the vote emoji', async () => {
    const calls = mockFetch([]);
    await reactStarter(env, '999');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe(
      `https://discord.com/api/v10/channels/999/messages/999/reactions/${encodeURIComponent(VOTE_EMOJI)}/@me`,
    );
  });

  it('is a no-op when the bot is unconfigured', async () => {
    const calls = mockFetch([]);
    await reactStarter({}, '999');
    expect(calls).toHaveLength(0);
  });

  it('never throws when Discord refuses', async () => {
    mockFetch([{ when: () => true, res: new Response('nope', { status: 500 }) }]);
    await expect(reactStarter(env, '999')).resolves.toBeUndefined();
  });
});
