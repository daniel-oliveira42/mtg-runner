import { afterEach, describe, expect, it, vi } from 'vitest';
import { rankingMessage, reactStarter, tallyVotes, VOTE_EMOJI, type VoteEnv } from '../src/votes';

const env: VoteEnv = {
  GITHUB_TOKEN: 'ghp_test',
  GITHUB_REPO: 'daniel/mtg-runner',
  DISCORD_BOT_TOKEN: 'bot_test',
  DISCORD_GUILD_ID: '555',
  DISCORD_FORUM_CHANNEL_ID: '777',
};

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

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const searchIssues = (items: unknown[]) => new Response(JSON.stringify({ items }), { status: 200 });

const issueUrl = (number: number) => `https://github.com/daniel/mtg-runner/issues/${number}`;

const issue = (number: number, title: string, threadId: string | null, labels: string[]) => ({
  number,
  title,
  html_url: issueUrl(number),
  labels: labels.map((name) => ({ name })),
  body: threadId ? `relato\n\n<!-- discord-thread: ${threadId} -->` : 'relato sem thread',
});

/** The starter post `createThread` wrote for `issueNumber`'s thread, with its reactions. */
const messageWithReactions = (issueNumber: number, reactions: { name: string; count: number; me: boolean }[]) =>
  json({
    content: `**Ana** relatou · \`0.0.9\`\n\nresumo do relato\n\nacompanhe em ${issueUrl(issueNumber)}`,
    reactions: reactions.map((r) => ({ emoji: { name: r.name }, count: r.count, me: r.me })),
  });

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

describe('rankingMessage', () => {
  it('says there are no votes yet when nothing was voted on', () => {
    expect(rankingMessage([{ issueNumber: 1, title: 'x', url: 'u', votes: 0 }])).toContain('ainda sem votos');
  });

  it('ranks by votes descending and links each issue', () => {
    const msg = rankingMessage([
      { issueNumber: 1, title: 'primeiro bug', url: 'https://x/1', votes: 2 },
      { issueNumber: 2, title: 'segundo bug', url: 'https://x/2', votes: 5 },
    ]);
    const lines = msg.split('\n').filter((l) => l.startsWith('1.') || l.startsWith('2.'));
    expect(lines[0]).toContain('#2 segundo bug');
    expect(lines[1]).toContain('#1 primeiro bug');
  });

  it('caps the ranking at the top 10', () => {
    const reports = Array.from({ length: 15 }, (_, i) => ({
      issueNumber: i,
      title: `bug ${i}`,
      url: `https://x/${i}`,
      votes: i + 1,
    }));
    const msg = rankingMessage(reports);
    expect(msg.match(/#\d+ bug/g)).toHaveLength(10);
    expect(msg).toContain('#14 bug 14');
    expect(msg).not.toContain('#4 bug 4');
  });
});

describe('tallyVotes', () => {
  it('counts the thread the Worker backlinked, not one typed into the report', async () => {
    const typed = { ...issue(1, 'bug', '111', []), body: 'relato <!-- discord-thread: 666 -->\n\n<!-- discord-thread: 111 -->' };
    const calls = mockFetch([
      { when: (u) => u.includes('/search/issues'), res: searchIssues([typed]) },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/111/messages/111',
        res: messageWithReactions(1, [{ name: VOTE_EMOJI, count: 2, me: true }]),
      },
      { when: (u) => u.includes('/threads/active'), res: json({ threads: [] }) },
    ]);
    await tallyVotes(env);
    expect(calls.some((c) => c.url.includes('/channels/666'))).toBe(false);
    expect(calls.some((c) => c.url === 'https://discord.com/api/v10/channels/111/messages/111')).toBe(true);
  });

  it("never lends another report's votes to an issue that backlinks its thread", async () => {
    // #20 lost its own backlink and its body points at #5's thread in the same forum
    const calls = mockFetch([
      {
        when: (u) => u.includes('/search/issues'),
        res: searchIssues([issue(5, 'bug votado', '444', []), issue(20, 'bug do vizinho', '444', [])]),
      },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/444/messages/444',
        res: messageWithReactions(5, [{ name: VOTE_EMOJI, count: 4, me: true }]),
      },
      { when: (u) => u.includes('/threads/active'), res: json({ threads: [] }) },
      { when: (u, m) => u === 'https://discord.com/api/v10/channels/777/threads' && m === 'POST', res: json({ id: '999' }) },
    ]);
    const out = await tallyVotes(env);
    expect(out.labeled).toBe(1);
    const label = calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/issues/5'))!;
    expect((label.body as { labels: string[] }).labels).toEqual(['votos:3']);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/issues/20'))).toBe(false);
    const ranking = calls.find((c) => c.url === 'https://discord.com/api/v10/channels/777/threads')!;
    const content = (ranking.body as { message: { content: string } }).message.content;
    expect(content).toContain('#5 bug votado');
    expect(content).not.toContain('#20');
  });

  it("matches the starter's issue link exactly, past any trailing whitespace", async () => {
    const calls = mockFetch([
      {
        when: (u) => u.includes('/search/issues'),
        res: searchIssues([issue(2, 'curto', '220', []), issue(20, 'longo', '202', []), issue(3, 'crlf', '303', [])]),
      },
      {
        // #2 backlinks a thread opened for #20, and #20 one opened for #2: neither is theirs
        when: (u) => u === 'https://discord.com/api/v10/channels/220/messages/220',
        res: messageWithReactions(20, [{ name: VOTE_EMOJI, count: 9, me: true }]),
      },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/202/messages/202',
        res: messageWithReactions(2, [{ name: VOTE_EMOJI, count: 9, me: true }]),
      },
      {
        // #3's own thread, read back with CRLF and a trailing newline: still #3's
        when: (u) => u === 'https://discord.com/api/v10/channels/303/messages/303',
        res: json({
          content: `**Ana** relatou · \`0.0.9\`\r\n\r\nresumo\r\n\r\nacompanhe em ${issueUrl(3)}\r\n`,
          reactions: [{ emoji: { name: VOTE_EMOJI }, count: 3, me: true }],
        }),
      },
      { when: (u) => u.includes('/threads/active'), res: json({ threads: [] }) },
    ]);
    await tallyVotes(env);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/issues/2'))).toBe(false);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/issues/20'))).toBe(false);
    const label = calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/issues/3'))!;
    expect((label.body as { labels: string[] }).labels).toEqual(['votos:2']);
  });

  it('is a no-op when GitHub is unconfigured', async () => {
    const calls = mockFetch([]);
    expect(await tallyVotes({})).toEqual({ reports: 0, labeled: 0, ranked: false });
    expect(calls).toHaveLength(0);
  });

  it('returns zero without throwing when the GitHub search fails', async () => {
    mockFetch([{ when: (u) => u.includes('/search/issues'), res: new Response('nope', { status: 500 }) }]);
    expect(await tallyVotes(env)).toEqual({ reports: 0, labeled: 0, ranked: false });
  });

  it('counts reports but skips labeling and ranking when Discord is unconfigured', async () => {
    mockFetch([
      { when: (u) => u.includes('/search/issues'), res: searchIssues([issue(1, 'bug', '111', [])]) },
    ]);
    const { GITHUB_TOKEN, GITHUB_REPO } = env;
    const out = await tallyVotes({ GITHUB_TOKEN, GITHUB_REPO });
    expect(out).toEqual({ reports: 1, labeled: 0, ranked: false });
  });

  it('tallies reactions into a votos:N label and creates the pinned ranking post', async () => {
    const calls = mockFetch([
      {
        when: (u) => u.includes('/search/issues'),
        res: searchIssues([
          issue(1, 'ataque duplicado', '111', []),
          issue(2, 'tooltip errado', '222', []),
        ]),
      },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/111/messages/111',
        res: messageWithReactions(1, [{ name: VOTE_EMOJI, count: 4, me: true }]),
      },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/222/messages/222',
        res: messageWithReactions(2, []),
      },
      {
        when: (u) => u.includes('/threads/active'),
        res: json({ threads: [] }),
      },
      {
        when: (u, m) => u === 'https://discord.com/api/v10/channels/777/threads' && m === 'POST',
        res: json({ id: '999' }),
      },
    ]);

    const out = await tallyVotes(env);
    expect(out).toEqual({ reports: 2, labeled: 1, ranked: true });

    const label = calls.find((c) => c.method === 'PATCH' && c.url.includes('/issues/1'))!;
    expect((label.body as { labels: string[] }).labels).toEqual(['votos:3']);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/issues/2'))).toBe(false);

    const labelCreate = calls.find((c) => c.method === 'POST' && c.url.endsWith('/labels'))!;
    expect(labelCreate.body).toMatchObject({ name: 'votos:3' });

    const ranking = calls.find((c) => c.url === 'https://discord.com/api/v10/channels/777/threads')!;
    expect((ranking.body as { name: string }).name).toBe('📊 ranking de votos');
    expect((ranking.body as { message: { content: string } }).message.content).toContain('#1 ataque duplicado');
    // issue titles are the players' text: the ranking never pings anyone
    expect(ranking.body).toMatchObject({ message: { allowed_mentions: { parse: [] } } });

    const pin = calls.find((c) => c.method === 'PATCH' && c.url === 'https://discord.com/api/v10/channels/999')!;
    expect(pin.body).toEqual({ flags: 2 });
  });

  it('edits the existing ranking post in place instead of creating a new one', async () => {
    const calls = mockFetch([
      { when: (u) => u.includes('/search/issues'), res: searchIssues([issue(1, 'bug', '111', ['votos:3'])]) },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/111/messages/111',
        res: messageWithReactions(1, [{ name: VOTE_EMOJI, count: 4, me: true }]),
      },
      {
        when: (u) => u.includes('/threads/active'),
        res: json({ threads: [{ id: '999', parent_id: '777', name: '📊 ranking de votos' }] }),
      },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/999/messages/999' && true,
        res: json({ content: 'placar antigo' }),
      },
    ]);

    const out = await tallyVotes(env);
    expect(out.ranked).toBe(true);
    // votes recomputed to the same 3 the issue already carries — no label PATCH needed.
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/issues/1'))).toBe(false);
    expect(calls.some((c) => c.method === 'POST' && c.url === 'https://discord.com/api/v10/channels/777/threads')).toBe(
      false,
    );
    const edit = calls.find((c) => c.method === 'PATCH' && c.url === 'https://discord.com/api/v10/channels/999/messages/999')!;
    expect((edit.body as { content: string }).content).toContain('#1 bug');
    expect(edit.body).toMatchObject({ allowed_mentions: { parse: [] } });
  });

  it('skips editing the ranking post when the content is already current', async () => {
    const current = rankingMessage([{ issueNumber: 1, title: 'bug', url: 'https://github.com/daniel/mtg-runner/issues/1', votes: 3 }]);
    const calls = mockFetch([
      { when: (u) => u.includes('/search/issues'), res: searchIssues([issue(1, 'bug', '111', ['votos:3'])]) },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/111/messages/111',
        res: messageWithReactions(1, [{ name: VOTE_EMOJI, count: 4, me: true }]),
      },
      {
        when: (u) => u.includes('/threads/active'),
        res: json({ threads: [{ id: '999', parent_id: '777', name: '📊 ranking de votos' }] }),
      },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/999/messages/999',
        res: json({ content: current }),
      },
    ]);

    const out = await tallyVotes(env);
    expect(out.ranked).toBe(true);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/messages/999'))).toBe(false);
  });

  it('never throws when the GitHub label PATCH fails', async () => {
    mockFetch([
      { when: (u) => u.includes('/search/issues'), res: searchIssues([issue(1, 'bug', '111', [])]) },
      {
        when: (u) => u === 'https://discord.com/api/v10/channels/111/messages/111',
        res: messageWithReactions(1, [{ name: VOTE_EMOJI, count: 2, me: true }]),
      },
      { when: (u) => u.includes('/issues/1') && u.includes('api.github.com'), res: new Response('nope', { status: 500 }) },
      { when: (u) => u.includes('/threads/active'), res: json({ threads: [] }) },
    ]);
    const out = await tallyVotes(env);
    expect(out.labeled).toBe(0);
  });
});
