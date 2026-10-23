import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  announceRelease,
  checkReleaseSecret,
  closeReportedIssues,
  parseRelease,
  postNovidades,
  type ReleaseEnv,
  type ReleaseRequest,
} from '../src/release';

const env: ReleaseEnv = {
  GITHUB_TOKEN: 'ghp_test',
  GITHUB_REPO: 'daniel/mtg-runner',
  DISCORD_BOT_TOKEN: 'bot_test',
  DISCORD_NOVIDADES_CHANNEL_ID: '111',
  DISCORD_TAG_FIXED: '222',
  DISCORD_REPORTER_IDS: JSON.stringify({ Ana: '999888777' }),
};

const req: ReleaseRequest = {
  version: '0.1.0+abc1234',
  date: '2026-09-15T00:00:00.000Z',
  highlights: ['novo tema escuro pra mesa'],
  fixes: ['corrige o bloqueio duplo', 'ajusta o tooltip do combate'],
  since: '2026-09-01T00:00:00.000Z',
};

function issueWithThread(number: number, reporter: string | null, threadId: string | null) {
  const who = reporter ? `- quem: ${reporter}` : null;
  const backlink = threadId ? `<!-- discord-thread: ${threadId} -->` : null;
  return {
    number,
    body: [
      'descrição do relato',
      '<details>',
      '<summary>diagnóstico</summary>',
      who,
      '</details>',
      backlink,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/** Route each call by URL so a test can make just one leg fail. */
function mockFetch(handlers: {
  discordMessages?: Response | Error;
  discordPatch?: Response | Error;
  githubSearch?: Response | Error;
}) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    let hit: Response | Error | undefined;
    if (url.includes('/search/issues')) hit = handlers.githubSearch;
    else if (method === 'PATCH') hit = handlers.discordPatch;
    else if (url.includes('discord.com')) hit = handlers.discordMessages;
    if (hit instanceof Error) throw hit;
    if (hit) return hit.clone();
    return new Response('{}', { status: 200 });
  });
  vi.stubGlobal('fetch', spy);
  return calls;
}

const searchResult = (items: { number: number; body: string }[]) =>
  new Response(JSON.stringify({ items }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('checkReleaseSecret', () => {
  const ask = (headers: Record<string, string>) =>
    new Request('https://edge.example/release', { method: 'POST', headers });

  it('refuses everyone while the Worker has no release secret', async () => {
    expect(await checkReleaseSecret(ask({ 'X-Mesao-Release-Secret': 'r3lease' }), env)).toEqual({
      ok: false,
      error: 'unconfigured',
    });
  });

  it('refuses the proxy secret alone: Pages holds it too', async () => {
    const withSecret = { ...env, RELEASE_SECRET: 'r3lease' };
    expect(await checkReleaseSecret(ask({ 'X-Mesao-Proxy-Secret': 's3cret' }), withSecret)).toEqual({
      ok: false,
      error: 'release-secret',
    });
    expect(await checkReleaseSecret(ask({ 'X-Mesao-Release-Secret': 's3cret' }), withSecret)).toEqual({
      ok: false,
      error: 'release-secret',
    });
    expect(await checkReleaseSecret(ask({ 'X-Mesao-Release-Secret': 'r3leas' }), withSecret)).toEqual({
      ok: false,
      error: 'release-secret',
    });
  });

  it('accepts the release secret', async () => {
    const withSecret = { ...env, RELEASE_SECRET: 'r3lease' };
    expect(await checkReleaseSecret(ask({ 'X-Mesao-Release-Secret': 'r3lease' }), withSecret)).toEqual({ ok: true });
  });
});

describe('parseRelease', () => {
  it('rejects a non-object and a missing version or since', () => {
    expect(parseRelease(null)).toEqual({ error: 'corpo inválido' });
    expect(parseRelease({ since: 'x' })).toEqual({ error: 'versão obrigatória' });
    expect(parseRelease({ version: '1.0.0' })).toEqual({ error: 'since obrigatório' });
  });

  it('takes only an ISO instant as since: it goes into the GitHub search', () => {
    expect(parseRelease({ version: '1.0.0', since: '2026-01-01 repo:outro/repo' })).toEqual({ error: 'since inválido' });
    expect(parseRelease({ version: '1.0.0', since: 'ontem' })).toEqual({ error: 'since inválido' });
    expect('error' in parseRelease({ version: '1.0.0', since: '2026-01-01T00:00:00Z' })).toBe(false);
  });

  it('accepts a valid release and defaults optional fields', () => {
    const out = parseRelease({ version: '1.0.0', since: '2026-01-01T00:00:00.000Z' });
    expect('error' in out).toBe(false);
    const ok = out as ReleaseRequest;
    expect(ok.version).toBe('1.0.0');
    expect(ok.highlights).toEqual([]);
    expect(ok.fixes).toEqual([]);
  });

  it('drops blank notes and caps each list', () => {
    const out = parseRelease({
      version: '1.0.0',
      since: '2026-01-01T00:00:00.000Z',
      highlights: ['  ', ...Array.from({ length: 40 }, (_, i) => `novidade ${i}`)],
      fixes: ['  ', ...Array.from({ length: 40 }, (_, i) => `correção ${i}`)],
    });
    expect('error' in out).toBe(false);
    const ok = out as ReleaseRequest;
    expect(ok.highlights.length).toBe(30);
    expect(ok.highlights[0]).toBe('Novidade 0');
    expect(ok.fixes.length).toBe(30);
    expect(ok.fixes[0]).toBe('Correção 0');
  });
});

describe('postNovidades', () => {
  it('posts the notes to the configured channel', async () => {
    const calls = mockFetch({ discordMessages: new Response('{}', { status: 200 }) });
    const ok = await postNovidades(env, req);
    expect(ok).toBe(true);
    const call = calls.find((c) => c.url.includes('/channels/111/messages'))!;
    const content = (call.body as { content: string }).content;
    expect(content).toContain('**Mesão atualizado!**');
    expect(content).toContain('v0.1.0');
    expect(content).not.toContain('abc1234');
    expect(content).toContain('**Novidades**');
    expect(content).toContain('Novo tema escuro pra mesa');
    expect(content).toContain('**Correções**');
    expect(content).toContain('Corrige o bloqueio duplo');
    expect(content).toContain('Ajusta o tooltip do combate');
    expect(content).not.toContain('diff:');
    expect(content).not.toContain('github.com');
    expect(call.body).toMatchObject({ allowed_mentions: { parse: [] } });
  });

  it('shows only the topics that have notes, and falls back when both are empty', async () => {
    const onlyHighlights: ReleaseRequest = { ...req, highlights: ['ajuste único'], fixes: [] };
    let calls = mockFetch({ discordMessages: new Response('{}', { status: 200 }) });
    await postNovidades(env, onlyHighlights);
    let content = (calls.find((c) => c.url.includes('/channels/111/messages'))!.body as { content: string }).content;
    expect(content).toContain('**Novidades**');
    expect(content).not.toContain('**Correções**');

    const empty: ReleaseRequest = { ...req, highlights: [], fixes: [] };
    calls = mockFetch({ discordMessages: new Response('{}', { status: 200 }) });
    await postNovidades(env, empty);
    content = (calls.find((c) => c.url.includes('/channels/111/messages'))!.body as { content: string }).content;
    expect(content).toContain('Ajustes internos');
  });

  it('is a no-op when the bot or channel is unconfigured', async () => {
    const calls = mockFetch({});
    const ok = await postNovidades({ GITHUB_TOKEN: 'x', GITHUB_REPO: 'a/b' }, req);
    expect(ok).toBe(false);
    expect(calls.length).toBe(0);
  });

  it('returns false instead of throwing when Discord refuses', async () => {
    mockFetch({ discordMessages: new Response('nope', { status: 500 }) });
    expect(await postNovidades(env, req)).toBe(false);
  });
});

describe('closeReportedIssues', () => {
  it('comments on the linked thread, retags it and mentions a mapped reporter', async () => {
    const calls = mockFetch({
      githubSearch: searchResult([issueWithThread(10, 'Ana', '555')]),
    });
    const out = await closeReportedIssues(env, req);
    expect(out).toEqual([{ issueNumber: 10, threadId: '555', notified: true }]);

    const search = calls.find((c) => c.url.includes('/search/issues'))!;
    expect(search.url).toContain(encodeURIComponent('repo:daniel/mtg-runner'));
    expect(search.url).toContain(encodeURIComponent('closed:>=2026-09-01T00:00:00.000Z'));

    const message = calls.find((c) => c.url === 'https://discord.com/api/v10/channels/555/messages')!;
    const content = (message.body as { content: string }).content;
    expect(content).toContain('v0.1.0');
    expect(content).not.toContain('abc1234');
    expect(content).toContain('<@999888777>');
    // the mapped reporter is the only one pinged
    expect(message.body).toMatchObject({ allowed_mentions: { parse: [], users: ['999888777'] } });

    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toBe('https://discord.com/api/v10/channels/555');
    expect(patch.body).toEqual({ applied_tags: ['222'] });
  });

  it('falls back to the plain name when the reporter has no mapped Discord id', async () => {
    const calls = mockFetch({ githubSearch: searchResult([issueWithThread(11, 'Beto', '556')]) });
    await closeReportedIssues(env, req);
    const message = calls.find((c) => c.url === 'https://discord.com/api/v10/channels/556/messages')!;
    expect((message.body as { content: string }).content).toContain('**Beto**');
    expect(message.body).toMatchObject({ allowed_mentions: { parse: [], users: [] } });
  });

  it('follows the backlink the Worker wrote, not one typed into the report', async () => {
    const typed = { number: 13, body: `<!-- discord-thread: 666 -->\n${issueWithThread(13, 'Ana', '557').body}` };
    const calls = mockFetch({ githubSearch: searchResult([typed]) });
    const out = await closeReportedIssues(env, req);
    expect(out).toEqual([{ issueNumber: 13, threadId: '557', notified: true }]);
    expect(calls.some((c) => c.url.includes('/channels/666'))).toBe(false);
  });

  it('skips notification when the issue has no backlinked thread', async () => {
    mockFetch({ githubSearch: searchResult([issueWithThread(12, 'Ana', null)]) });
    const out = await closeReportedIssues(env, req);
    expect(out).toEqual([{ issueNumber: 12, threadId: null, notified: false }]);
  });

  it('returns an empty list without throwing when GitHub search fails', async () => {
    mockFetch({ githubSearch: new Response('nope', { status: 500 }) });
    expect(await closeReportedIssues(env, req)).toEqual([]);
  });

  it('is a no-op when GitHub is unconfigured', async () => {
    const calls = mockFetch({});
    expect(await closeReportedIssues({}, req)).toEqual([]);
    expect(calls.length).toBe(0);
  });
});

describe('announceRelease', () => {
  it('runs the announcement and the issue sweep together', async () => {
    mockFetch({
      discordMessages: new Response('{}', { status: 200 }),
      githubSearch: searchResult([issueWithThread(20, 'Ana', '777')]),
    });
    const out = await announceRelease(env, req);
    expect(out.announced).toBe(true);
    expect(out.closed).toEqual([{ issueNumber: 20, threadId: '777', notified: true }]);
  });
});
