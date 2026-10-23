/**
 * POST /release: called by CI after a green deploy on `develop` (V1.6 fase 2,
 * ADR-046) — the caminho de volta that ADR-044 left open. Two jobs, same
 * "Discord never holds state" split as ADR-044:
 *
 * 1. Post the release notes to #novidades — a notification, not a record.
 * 2. For every report closed since the last announcement, comment on its
 *    Discord thread, retag it "corrigido" and ping whoever reported it — the
 *    `<!-- discord-thread: … -->` backlink ADR-044 writes into the issue body
 *    is how this finds the thread; a `- quem: …` fact in that same body plus
 *    an optional name→id map is how it finds who to ping.
 *
 * Best-effort throughout: a quiet Discord never fails the request, because
 * the caller (the CI script) still needs to write `changelog.json` either way.
 */
import { allowedMentions, isStarterFor, threadIdOf } from './discord';
import { edgeLog } from './log';

export interface ReleaseEnv {
  /** fine-grained PAT, Issues: write (shared with ADR-044's /feedback) */
  GITHUB_TOKEN?: string;
  /** "owner/repo" */
  GITHUB_REPO?: string;
  DISCORD_BOT_TOKEN?: string;
  /** plain text channel, not the #relatos forum */
  DISCORD_NOVIDADES_CHANNEL_ID?: string;
  /** forum tag applied when a report's issue closes ("corrigido") */
  DISCORD_TAG_FIXED?: string;
  /** JSON map from the free-text "quem" name to a Discord user id */
  DISCORD_REPORTER_IDS?: string;
  /** CI's own credential for this route (`X-Mesao-Release-Secret`); never on Pages. Unset → refused. */
  RELEASE_SECRET?: string;
}

export interface ReleaseRequest {
  version: string;
  date: string;
  /** feat: commits — "Novidades" (ADR-048) */
  highlights: string[];
  /** fix: commits — "Correções" (ADR-048) */
  fixes: string[];
  /** ISO instant: only issues closed at/after this count as "since the last announcement" */
  since: string;
}

const TITLE_MAX = 240;
const NOTE_MAX = 240;
const NOTES_MAX = 30;

const REPORTER_RE = /^-\s*quem:\s*(.+)$/m;
const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

function sentenceCase(value: string): string {
  return value.replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase('pt-BR'));
}

function noteList(v: unknown): string[] {
  return Array.isArray(v)
    ? v
        .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
        .map((n) => sentenceCase(n.trim().slice(0, NOTE_MAX)))
        .slice(0, NOTES_MAX)
    : [];
}

/** Constant time, whatever the lengths: both sides are hashed to the same size first. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

/**
 * Only CI announces. EDGE_PROXY_SECRET cannot tell CI apart: the Pages proxy
 * holds it for every browser behind Access, and deployments older than its
 * `X-Mesao-Via` marker still forward /release with it. So this route takes its
 * own secret, held by the Worker and the GitHub Actions runner only — and with
 * none configured on the Worker, nobody may announce (fail closed).
 */
export async function checkReleaseSecret(
  request: Request,
  env: ReleaseEnv,
): Promise<{ ok: true } | { ok: false; error: 'unconfigured' | 'release-secret' }> {
  const expected = env.RELEASE_SECRET?.trim();
  if (!expected) return { ok: false, error: 'unconfigured' };
  const got = request.headers.get('X-Mesao-Release-Secret')?.trim() ?? '';
  return (await sameSecret(got, expected)) ? { ok: true } : { ok: false, error: 'release-secret' };
}

/** Pure validation, so the route's contract is testable without a Worker. */
export function parseRelease(raw: unknown): ReleaseRequest | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'corpo inválido' };
  const o = raw as Record<string, unknown>;
  const version = str(o.version, TITLE_MAX);
  if (!version) return { error: 'versão obrigatória' };
  const since = str(o.since, 60);
  if (!since) return { error: 'since obrigatório' };
  // it lands inside a GitHub search query: an instant, never more qualifiers
  if (!ISO_INSTANT_RE.test(since) || Number.isNaN(Date.parse(since))) return { error: 'since inválido' };
  return {
    version,
    date: str(o.date, 60) ?? new Date().toISOString(),
    highlights: noteList(o.highlights),
    fixes: noteList(o.fixes),
    since,
  };
}

/** `0.0.1+de43643` → `v0.0.1` — the SHA suffix keeps releases unique but never shows in Discord (ADR-048). */
function displayVersion(version: string): string {
  return `v${version.split('+')[0]}`;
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

function discordHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bot ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'mtg-runner-edge',
  };
}

function releaseMessage(req: ReleaseRequest): string {
  const lines = [`**Mesão atualizado!** — ${displayVersion(req.version)}`];
  if (req.highlights.length) {
    lines.push('', '**Novidades**');
    lines.push(...req.highlights.map((n) => `- ${sentenceCase(n)}`));
  }
  if (req.fixes.length) {
    lines.push('', '**Correções**');
    lines.push(...req.fixes.map((n) => `- ${sentenceCase(n)}`));
  }
  if (!req.highlights.length && !req.fixes.length) {
    lines.push('', '- Ajustes internos');
  }
  return lines.join('\n').slice(0, 2000);
}

/** Best-effort: returns false when unconfigured or Discord refuses — never throws. */
export async function postNovidades(env: ReleaseEnv, req: ReleaseRequest): Promise<boolean> {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_NOVIDADES_CHANNEL_ID) return false;
  try {
    const res = await fetch(
      `https://discord.com/api/v10/channels/${env.DISCORD_NOVIDADES_CHANNEL_ID}/messages`,
      {
        method: 'POST',
        headers: discordHeaders(env.DISCORD_BOT_TOKEN),
        body: JSON.stringify({ content: releaseMessage(req), allowed_mentions: allowedMentions() }),
      },
    );
    if (!res.ok) {
      edgeLog('release.novidades-failed', { status: res.status });
      return false;
    }
    return true;
  } catch (e) {
    edgeLog('release.novidades-failed', { error: e instanceof Error ? e.message : 'erro' });
    return false;
  }
}

interface ClosedIssue {
  number: number;
  url: string;
  body: string;
}

async function searchClosedSince(env: ReleaseEnv, since: string): Promise<ClosedIssue[]> {
  const q = `repo:${env.GITHUB_REPO} is:issue label:via:mesa is:closed closed:>=${since}`;
  const res = await fetch(`https://api.github.com/search/issues?q=${encodeURIComponent(q)}&per_page=50`, {
    headers: githubHeaders(env.GITHUB_TOKEN!),
  });
  if (!res.ok) throw new Error(`github search ${res.status}`);
  const data = (await res.json()) as { items?: { number: number; html_url?: string; body?: string | null }[] };
  return (data.items ?? []).map((i) => ({ number: i.number, url: i.html_url ?? '', body: i.body ?? '' }));
}

function safeParseMap(raw: string): Record<string, string> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    /* unset/misconfigured map: fall back to plain name */
  }
  return null;
}

/** The thanks line, and the one user id it may ping. */
function reporterMention(env: ReleaseEnv, body: string): { text: string; userId?: string } {
  const name = body.match(REPORTER_RE)?.[1]?.trim();
  if (!name) return { text: 'valeu pelo relato' };
  const id = env.DISCORD_REPORTER_IDS ? safeParseMap(env.DISCORD_REPORTER_IDS)?.[name] : undefined;
  return id ? { text: `valeu, <@${id}>`, userId: id } : { text: `valeu, **${name}**` };
}

/**
 * Comment + retag one thread. Best-effort: a failure here still lets the loop continue.
 * Only when the thread's starter message is the post `createThread` wrote for
 * this very issue — a backlink read from the body is never trusted on its own.
 */
async function notifyThread(env: ReleaseEnv, threadId: string, req: ReleaseRequest, issue: ClosedIssue): Promise<boolean> {
  try {
    const starter = await fetch(`https://discord.com/api/v10/channels/${threadId}/messages/${threadId}`, {
      headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
    });
    const starterContent = starter.ok ? ((await starter.json()) as { content?: unknown }).content : undefined;
    if (!isStarterFor(starterContent, issue.url)) {
      edgeLog('release.thread-mismatch', { threadId, status: starter.status });
      return false;
    }
    const thanks = reporterMention(env, issue.body);
    const content = `✅ corrigido em \`${displayVersion(req.version)}\` — ${thanks.text}!`;
    const res = await fetch(`https://discord.com/api/v10/channels/${threadId}/messages`, {
      method: 'POST',
      headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
      body: JSON.stringify({ content, allowed_mentions: allowedMentions(thanks.userId ? [thanks.userId] : []) }),
    });
    if (!res.ok) {
      edgeLog('release.thread-failed', { threadId, status: res.status });
      return false;
    }
    if (env.DISCORD_TAG_FIXED) {
      await fetch(`https://discord.com/api/v10/channels/${threadId}`, {
        method: 'PATCH',
        headers: discordHeaders(env.DISCORD_BOT_TOKEN!),
        body: JSON.stringify({ applied_tags: [env.DISCORD_TAG_FIXED] }),
      });
    }
    return true;
  } catch (e) {
    edgeLog('release.thread-failed', { threadId, error: e instanceof Error ? e.message : 'erro' });
    return false;
  }
}

export interface ClosedReport {
  issueNumber: number;
  threadId: string | null;
  notified: boolean;
}

/** Never throws: a search or notify failure just means fewer threads get closed out this run. */
export async function closeReportedIssues(env: ReleaseEnv, req: ReleaseRequest): Promise<ClosedReport[]> {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return [];
  let issues: ClosedIssue[];
  try {
    issues = await searchClosedSince(env, req.since);
  } catch (e) {
    edgeLog('release.search-failed', { error: e instanceof Error ? e.message : 'erro' });
    return [];
  }
  const results: ClosedReport[] = [];
  for (const issue of issues) {
    const threadId = threadIdOf(issue.body);
    const notified =
      threadId !== null && !!env.DISCORD_BOT_TOKEN ? await notifyThread(env, threadId, req, issue) : false;
    results.push({ issueNumber: issue.number, threadId, notified });
  }
  return results;
}

export interface ReleaseResult {
  announced: boolean;
  closed: ClosedReport[];
}

export async function announceRelease(env: ReleaseEnv, req: ReleaseRequest): Promise<ReleaseResult> {
  const [announced, closed] = await Promise.all([postNovidades(env, req), closeReportedIssues(env, req)]);
  return { announced, closed };
}
