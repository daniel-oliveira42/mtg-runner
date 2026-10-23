import { afterEach, describe, expect, it, vi } from 'vitest';
import { stripThreadMarkers, threadIdOf } from '../src/discord';
import {
  createIssue,
  fileFeedback,
  parseFeedback,
  type FeedbackEnv,
  type FeedbackRequest,
} from '../src/feedback';

const env: FeedbackEnv = {
  GITHUB_TOKEN: 'ghp_test',
  GITHUB_REPO: 'daniel/mtg-runner',
  DISCORD_BOT_TOKEN: 'bot_test',
  DISCORD_GUILD_ID: '555',
  DISCORD_FORUM_CHANNEL_ID: '777',
  DISCORD_TAG_OPEN: '888',
};

const req: FeedbackRequest = {
  kind: 'bug',
  title: '[bug] o dano não passou',
  body: 'o dano não passou\n\n<details>\n<summary>diagnóstico</summary>\n\n- seed: `7`\n\n</details>',
  summary: 'o dano não passou',
  reporter: 'Ana',
  version: '0.1.0+abc1234',
};

/** Route each call by URL so a test can make just one leg fail. */
function mockFetch(handlers: { github?: Response | Error; discord?: Response | Error }) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const hit = url.includes('discord.com') ? handlers.discord : handlers.github;
    if (hit instanceof Error) throw hit;
    if (hit) return hit.clone();
    return new Response('{}', { status: 200 });
  });
  vi.stubGlobal('fetch', spy);
  return calls;
}

const issueOk = () =>
  new Response(JSON.stringify({ number: 42, html_url: 'https://github.com/daniel/mtg-runner/issues/42' }), {
    status: 200,
  });
const threadOk = () => new Response(JSON.stringify({ id: '999' }), { status: 200 });

/** Anything the strip treats as a backlink: none may survive it. */
const LOOKALIKE = /<!--\s*discord-thread\b[^>]*-->/i;

afterEach(() => vi.unstubAllGlobals());

describe('parseFeedback', () => {
  it('rejects a non-object, an unknown kind and a missing title or body', () => {
    expect(parseFeedback(null)).toEqual({ error: 'corpo inválido' });
    expect(parseFeedback({ kind: 'spam', title: 't', body: 'b' })).toEqual({ error: 'tipo inválido' });
    expect(parseFeedback({ kind: 'bug', title: '  ', body: 'b' })).toEqual({ error: 'título obrigatório' });
    expect(parseFeedback({ kind: 'bug', title: 't', body: '' })).toEqual({ error: 'corpo obrigatório' });
  });

  it('accepts a valid report and defaults the optional fields', () => {
    const out = parseFeedback({ kind: 'ui', title: 'algo', body: 'corpo' });
    expect(out).toEqual({
      kind: 'ui',
      title: 'algo',
      body: 'corpo',
      summary: 'algo',
      reporter: null,
      version: 'desconhecida',
    });
  });

  it('clamps oversized fields instead of refusing them', () => {
    const out = parseFeedback({
      kind: 'bug',
      title: 'x'.repeat(500),
      body: 'y'.repeat(100_000),
      summary: 'z'.repeat(5_000),
      reporter: 'w'.repeat(200),
    });
    expect('error' in out).toBe(false);
    const ok = out as FeedbackRequest;
    expect(ok.title.length).toBe(240);
    expect(ok.body.length).toBe(60_000);
    expect(ok.summary.length).toBe(1_200);
    expect(ok.reporter!.length).toBe(60);
  });

  it('drops a thread backlink typed into the report: only the Worker writes one', () => {
    const out = parseFeedback({
      kind: 'bug',
      title: 't',
      body: 'antes <!-- discord-thread: 123 --> depois <!--discord-thread:456-->',
      summary: 'resumo <!-- discord-thread: 789 -->',
    }) as FeedbackRequest;
    expect(out.body).not.toMatch(/discord-thread/);
    expect(out.summary).not.toMatch(/discord-thread/);
    expect(out.body).toContain('antes');
    expect(out.body).toContain('depois');
  });

  it('defuses a backlink that removing a nested one would splice together', () => {
    const nested = '<<!-- discord-thread -->!-- discord-thread: 666 -->';
    const out = parseFeedback({
      kind: 'bug',
      title: nested,
      body: `antes ${nested} depois`,
      summary: nested,
    }) as FeedbackRequest;
    for (const field of [out.title, out.body, out.summary]) {
      expect(threadIdOf(field)).toBeNull();
      expect(field).not.toMatch(LOOKALIKE);
    }
    expect(out.body).toBe('antes &lt;!-- discord-thread: 666 --> depois');
  });

  it('leaves report text without a backlink as typed and strips a plain one as before', () => {
    const plain = 'antes <!-- comentário --> depois\n<!-- discord-threads: 1 --> e <!-- discord-thread sem fechar >';
    expect(stripThreadMarkers(plain)).toBe(plain);
    expect(stripThreadMarkers('a <!-- comentário --> b <!-- discord-thread: 1 --> c')).toBe(
      'a <!-- comentário --> b  c',
    );
  });

  it('handles deep nesting plus a long run of unclosed openers quickly', () => {
    const depth = 1_000;
    const nested =
      '<'.repeat(depth) +
      '<!--discord-thread-->' +
      '!--discord-thread-->'.repeat(depth - 1) +
      '!--discord-thread: 666 -->';
    // About the body cap; no `>` after the nested part.
    const body = nested + '<!--discord-thread'.repeat(2_200);
    const start = performance.now();
    const out = parseFeedback({ kind: 'bug', title: 't', body }) as FeedbackRequest;
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(threadIdOf(out.body)).toBeNull();
    expect(out.body).not.toMatch(LOOKALIKE);
  });
});

describe('createIssue', () => {
  it('labels the issue by kind and marks it as coming from the table', async () => {
    const calls = mockFetch({ github: issueOk() });
    const issue = await createIssue(env, req);
    expect(issue).toEqual({ number: 42, url: 'https://github.com/daniel/mtg-runner/issues/42' });
    expect(calls[0]!.url).toBe('https://api.github.com/repos/daniel/mtg-runner/issues');
    expect((calls[0]!.body as { labels: string[] }).labels).toEqual(['tipo:bug', 'via:mesa']);
  });

  it('throws when GitHub refuses', async () => {
    mockFetch({ github: new Response('nope', { status: 403 }) });
    await expect(createIssue(env, req)).rejects.toThrow('github 403');
  });
});

describe('fileFeedback', () => {
  it('opens the issue, mirrors it into the forum and backlinks the thread', async () => {
    const calls = mockFetch({ github: issueOk(), discord: threadOk() });
    const out = await fileFeedback(env, req);
    expect(out).toEqual({
      issueNumber: 42,
      issueUrl: 'https://github.com/daniel/mtg-runner/issues/42',
      threadUrl: 'https://discord.com/channels/555/999',
    });

    const thread = calls.find((c) => c.url.includes('/threads'))!;
    expect(thread.body).toMatchObject({ applied_tags: ['888'] });
    const content = (thread.body as { message: { content: string } }).message.content;
    expect(content).toContain('Ana');
    expect(content).toContain('https://github.com/daniel/mtg-runner/issues/42');
    // The log annex stays in the issue; the forum post is a pointer.
    expect(content).not.toContain('<details>');
    // Free text from the table never pings the server (@everyone, roles, people).
    expect(thread.body).toMatchObject({ message: { allowed_mentions: { parse: [] } } });

    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toBe('https://api.github.com/repos/daniel/mtg-runner/issues/42');
    expect((patch.body as { body: string }).body).toContain('<!-- discord-thread: 999 -->');

    // Votar é reagir (V1.6 fase 3, ADR-047): o bot já deixa o 👍 pronto na mensagem inicial da thread.
    const react = calls.find((c) => c.method === 'PUT' && c.url.includes('/reactions/'))!;
    expect(react.url).toBe(
      'https://discord.com/api/v10/channels/999/messages/999/reactions/%F0%9F%91%8D/@me',
    );
  });

  it('still succeeds when Discord fails — the issue is the record', async () => {
    mockFetch({ github: issueOk(), discord: new Response('down', { status: 500 }) });
    const out = await fileFeedback(env, req);
    expect(out.issueNumber).toBe(42);
    expect(out.threadUrl).toBeNull();
  });

  it('skips Discord entirely when the bot is unconfigured', async () => {
    const calls = mockFetch({ github: issueOk() });
    const out = await fileFeedback({ GITHUB_TOKEN: 'x', GITHUB_REPO: 'a/b' }, req);
    expect(out.threadUrl).toBeNull();
    expect(calls.some((c) => c.url.includes('discord.com'))).toBe(false);
  });

  it('propagates a GitHub failure — nothing was recorded', async () => {
    mockFetch({ github: new Response('nope', { status: 500 }) });
    await expect(fileFeedback(env, req)).rejects.toThrow('github 500');
  });
});
