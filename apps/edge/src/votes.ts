/**
 * V1.6 fase 3 (ADR-047): votação por reação vira prioridade. `reactStarter`
 * (chamado por `fileFeedback`, ADR-044) reage 👍 no post inicial de cada
 * thread de #relatos assim que ela é criada — votar é um clique, não precisa
 * de conta nova nem de comando. `tallyVotes` é o cron que soma essas reações:
 * escreve `votos:N` na issue correspondente e mantém um post FIXADO no
 * próprio fórum #relatos com o ranking (um canal Forum não aceita mensagem
 * solta — "post fixado" aqui é uma thread com a flag PINNED do Discord, cuja
 * mensagem inicial é reescrita a cada corrida).
 *
 * Mesmo raciocínio de "bot sem processo" da ADR-044 item 3: tudo é REST, e o
 * cron mora no próprio Worker edge (Cron Trigger, `wrangler.toml`) em vez de
 * um job de CI novo — não há segredo do GitHub/Discord fora do Worker, e não
 * há estado novo pra guardar (o placar mora nas reações da mensagem; o post
 * do ranking é achado de novo a cada corrida pelo nome entre as threads
 * ativas da guild, sem DO nem KV).
 */
import { allowedMentions, isStarterFor, threadIdOf } from './discord';
import { edgeLog } from './log';

export const VOTE_EMOJI = '👍';
const RANKING_THREAD_NAME = '📊 ranking de votos';
const RANKING_TOP_N = 10;
const VOTES_LABEL_RE = /^votos:\d+$/;
const VOTES_LABEL_COLOR = 'fbca04';
/** Forum threads pin via the channel PINNED flag (Discord docs, thread flags). */
const PINNED_FLAG = 1 << 1;

export interface VoteEnv {
  GITHUB_TOKEN?: string;
  /** "owner/repo" */
  GITHUB_REPO?: string;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_GUILD_ID?: string;
  DISCORD_FORUM_CHANNEL_ID?: string;
}

function discordHeaders(token: string): HeadersInit {
  return { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'mtg-runner-edge' };
}

function githubHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'mtg-runner-edge',
    'Content-Type': 'application/json',
  };
}

/**
 * Best-effort: called right after a thread is created (ADR-044). A forum
 * post's starter message shares the thread's id, so this is the only id a
 * caller needs. A failed react just means the count starts one reaction
 * short of what the bot itself would have added — never blocks filing.
 */
export async function reactStarter(env: VoteEnv, threadId: string): Promise<void> {
  if (!env.DISCORD_BOT_TOKEN) return;
  try {
    const res = await fetch(
      `https://discord.com/api/v10/channels/${threadId}/messages/${threadId}/reactions/${encodeURIComponent(VOTE_EMOJI)}/@me`,
      { method: 'PUT', headers: discordHeaders(env.DISCORD_BOT_TOKEN) },
    );
    if (!res.ok) edgeLog('votes.react-failed', { threadId, status: res.status });
  } catch (e) {
    edgeLog('votes.react-failed', { threadId, error: e instanceof Error ? e.message : 'erro' });
  }
}

async function fetchVotes(env: VoteEnv, threadId: string, issueUrl: string): Promise<number> {
  const res = await fetch(`https://discord.com/api/v10/channels/${threadId}/messages/${threadId}`, {
    headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
  });
  if (!res.ok) throw new Error(`discord message ${res.status}`);
  const data = (await res.json()) as {
    content?: unknown;
    reactions?: { emoji: { name: string | null }; count: number; me: boolean }[];
  };
  // The backlink comes from an issue body the player wrote most of: count only
  // the thread whose starter post `createThread` wrote for this very issue.
  if (!isStarterFor(data.content, issueUrl)) throw new Error('discord thread belongs to another issue');
  const reaction = data.reactions?.find((r) => r.emoji.name === VOTE_EMOJI);
  if (!reaction) return 0;
  // The bot's own reaction (reactStarter) isn't a vote.
  return Math.max(0, reaction.count - (reaction.me ? 1 : 0));
}

interface OpenReport {
  issueNumber: number;
  title: string;
  url: string;
  labels: string[];
  threadId: string | null;
  votes: number;
}

async function searchOpenReports(env: VoteEnv): Promise<OpenReport[]> {
  const q = `repo:${env.GITHUB_REPO} is:issue is:open label:via:mesa`;
  const res = await fetch(`https://api.github.com/search/issues?q=${encodeURIComponent(q)}&per_page=100`, {
    headers: githubHeaders(env.GITHUB_TOKEN!),
  });
  if (!res.ok) throw new Error(`github search ${res.status}`);
  const data = (await res.json()) as {
    items?: { number: number; title: string; html_url: string; body?: string | null; labels?: { name: string }[] }[];
  };
  return (data.items ?? []).map((i) => ({
    issueNumber: i.number,
    title: i.title,
    url: i.html_url,
    labels: (i.labels ?? []).map((l) => l.name),
    threadId: i.body ? threadIdOf(i.body) : null,
    votes: 0,
  }));
}

/** Best-effort, and only once per run: the label may already exist repo-wide from an earlier count. */
async function ensureVotesLabel(env: VoteEnv, name: string, attempted: Set<string>): Promise<void> {
  if (attempted.has(name)) return;
  attempted.add(name);
  try {
    await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/labels`, {
      method: 'POST',
      headers: githubHeaders(env.GITHUB_TOKEN!),
      body: JSON.stringify({ name, color: VOTES_LABEL_COLOR, description: 'votos por reação 👍 na thread do relato' }),
    });
  } catch {
    /* already exists, or the PATCH below auto-creates it — either way that PATCH is what matters */
  }
}

/** Replaces any stale `votos:N` label with the fresh count. Skips the PATCH when nothing changed. */
async function syncVoteLabel(env: VoteEnv, report: OpenReport, attempted: Set<string>): Promise<boolean> {
  const kept = report.labels.filter((l) => !VOTES_LABEL_RE.test(l));
  const next = report.votes > 0 ? [...kept, `votos:${report.votes}`] : kept;
  if (JSON.stringify([...next].sort()) === JSON.stringify([...report.labels].sort())) return false;
  if (report.votes > 0) await ensureVotesLabel(env, `votos:${report.votes}`, attempted);
  try {
    const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues/${report.issueNumber}`, {
      method: 'PATCH',
      headers: githubHeaders(env.GITHUB_TOKEN!),
      body: JSON.stringify({ labels: next }),
    });
    return res.ok;
  } catch (e) {
    edgeLog('votes.label-failed', { issue: report.issueNumber, error: e instanceof Error ? e.message : 'erro' });
    return false;
  }
}

export function rankingMessage(reports: { issueNumber: number; title: string; url: string; votes: number }[]): string {
  const ranked = reports
    .filter((r) => r.votes > 0)
    .sort((a, b) => b.votes - a.votes)
    .slice(0, RANKING_TOP_N);
  const lines = ['**ranking de votos**', ''];
  if (ranked.length === 0) {
    lines.push('ainda sem votos — reaja 👍 na thread do relato que você quer ver resolvido primeiro.');
  } else {
    ranked.forEach((r, i) => lines.push(`${i + 1}. **${r.votes}** 👍 — [#${r.issueNumber} ${r.title}](${r.url})`));
  }
  return lines.join('\n').slice(0, 2000);
}

async function findRankingThreadId(env: VoteEnv): Promise<string | null> {
  const res = await fetch(`https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}/threads/active`, {
    headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
  });
  if (!res.ok) throw new Error(`discord active threads ${res.status}`);
  const data = (await res.json()) as { threads?: { id: string; parent_id: string | null; name: string }[] };
  const found = (data.threads ?? []).find(
    (t) => t.parent_id === env.DISCORD_FORUM_CHANNEL_ID && t.name === RANKING_THREAD_NAME,
  );
  return found?.id ?? null;
}

async function createRankingThread(env: VoteEnv, content: string): Promise<string | null> {
  const res = await fetch(`https://discord.com/api/v10/channels/${env.DISCORD_FORUM_CHANNEL_ID}/threads`, {
    method: 'POST',
    headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
    body: JSON.stringify({ name: RANKING_THREAD_NAME, message: { content, allowed_mentions: allowedMentions() } }),
  });
  if (!res.ok) throw new Error(`discord create ranking ${res.status}`);
  const data = (await res.json()) as { id?: string };
  if (!data.id) return null;
  // Pin so the post survives the forum's auto-archive and stays on top; best-effort (needs Manage Threads).
  try {
    await fetch(`https://discord.com/api/v10/channels/${data.id}`, {
      method: 'PATCH',
      headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
      body: JSON.stringify({ flags: PINNED_FLAG }),
    });
  } catch {
    /* not pinned yet; next run still finds it by name among active threads */
  }
  return data.id;
}

/** Edits the pinned post in place; only skips the PATCH when the content is already current. */
async function updateRankingThread(env: VoteEnv, threadId: string, content: string): Promise<boolean> {
  try {
    const current = await fetch(`https://discord.com/api/v10/channels/${threadId}/messages/${threadId}`, {
      headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
    });
    if (current.ok) {
      const data = (await current.json()) as { content?: string };
      if (data.content === content) return true;
    }
    const res = await fetch(`https://discord.com/api/v10/channels/${threadId}/messages/${threadId}`, {
      method: 'PATCH',
      headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
      body: JSON.stringify({ content, allowed_mentions: allowedMentions() }),
    });
    return res.ok;
  } catch (e) {
    edgeLog('votes.ranking-failed', { threadId, error: e instanceof Error ? e.message : 'erro' });
    return false;
  }
}

/** Requires bot + forum + guild id (listing active threads is a guild-level endpoint) — otherwise a no-op. */
async function updateRankingPost(env: VoteEnv, reports: OpenReport[]): Promise<boolean> {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_FORUM_CHANNEL_ID || !env.DISCORD_GUILD_ID) return false;
  const content = rankingMessage(reports);
  try {
    const threadId = await findRankingThreadId(env);
    if (threadId) return updateRankingThread(env, threadId, content);
    return (await createRankingThread(env, content)) !== null;
  } catch (e) {
    edgeLog('votes.ranking-failed', { error: e instanceof Error ? e.message : 'erro' });
    return false;
  }
}

export interface TallyResult {
  reports: number;
  labeled: number;
  ranked: boolean;
}

/** Never throws: a partial failure just means fewer issues get a fresh label or an unranked post this run. */
export async function tallyVotes(env: VoteEnv): Promise<TallyResult> {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return { reports: 0, labeled: 0, ranked: false };
  let reports: OpenReport[];
  try {
    reports = await searchOpenReports(env);
  } catch (e) {
    edgeLog('votes.search-failed', { error: e instanceof Error ? e.message : 'erro' });
    return { reports: 0, labeled: 0, ranked: false };
  }
  if (!env.DISCORD_BOT_TOKEN) return { reports: reports.length, labeled: 0, ranked: false };

  for (const r of reports) {
    if (!r.threadId) continue;
    try {
      r.votes = await fetchVotes(env, r.threadId, r.url);
    } catch (e) {
      edgeLog('votes.count-failed', { issue: r.issueNumber, error: e instanceof Error ? e.message : 'erro' });
    }
  }

  const attempted = new Set<string>();
  let labeled = 0;
  for (const r of reports) {
    if (await syncVoteLabel(env, r, attempted)) labeled++;
  }

  const ranked = await updateRankingPost(env, reports);
  return { reports: reports.length, labeled, ranked };
}
