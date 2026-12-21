/**
 * POST /feedback: file playtest feedback as a GitHub issue — the record — and
 * mirror it into a Discord forum channel — the notification (ADR-044). The chat
 * channel where the players hang out is never written to.
 *
 * The issue is the source of truth, so a Discord failure still answers 200: the
 * report is already saved and the table is mid-game. The forum thread id is
 * appended to the issue body afterwards, which is how the deploy job later finds
 * the thread to mark "corrigido".
 */
import { allowedMentions, issueLinkLine, stripThreadMarkers, threadMarker } from './discord';
import { edgeLog } from './log';
import { reactStarter } from './votes';

export const KINDS = ['bug', 'regra', 'ui', 'sugestão'] as const;
export type FeedbackKind = (typeof KINDS)[number];

const TITLE_MAX = 240;
const BODY_MAX = 60_000;
const SUMMARY_MAX = 1_200;
/** Discord forum thread names cap at 100. */
const THREAD_NAME_MAX = 100;

export const FEEDBACK_LIMIT = 10;
export const FEEDBACK_WINDOW_MS = 10 * 60 * 1000;
export const FEEDBACK_GLOBAL_LIMIT = 30;
export const FEEDBACK_GLOBAL_WINDOW_MS = 60 * 60 * 1000;

export interface FeedbackEnv {
  /** fine-grained PAT, Issues: write */
  GITHUB_TOKEN?: string;
  /** "owner/repo" */
  GITHUB_REPO?: string;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_GUILD_ID?: string;
  /** forum channel that holds one thread per report */
  DISCORD_FORUM_CHANNEL_ID?: string;
  /** Private staff text channel. When set, new reports await review there. */
  DISCORD_TRIAGE_CHANNEL_ID?: string;
  /** forum tag applied on creation ("aberto") */
  DISCORD_TAG_OPEN?: string;
}

export interface FeedbackRequest {
  kind: FeedbackKind;
  title: string;
  body: string;
  summary: string;
  reporter: string | null;
  version: string;
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = stripThreadMarkers(v).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

/** Pure validation, so the route's contract is testable without a Worker. */
export function parseFeedback(raw: unknown): FeedbackRequest | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'corpo inválido' };
  const o = raw as Record<string, unknown>;
  const kind = typeof o.kind === 'string' ? o.kind : '';
  if (!(KINDS as readonly string[]).includes(kind)) return { error: 'tipo inválido' };
  const title = str(o.title, TITLE_MAX);
  if (!title) return { error: 'título obrigatório' };
  const body = str(o.body, BODY_MAX);
  if (!body) return { error: 'corpo obrigatório' };
  return {
    kind: kind as FeedbackKind,
    title,
    body,
    summary: str(o.summary, SUMMARY_MAX) ?? title,
    reporter: str(o.reporter, 60),
    version: str(o.version, 60) ?? 'desconhecida',
  };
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

export async function createIssue(
  env: FeedbackEnv,
  req: FeedbackRequest,
): Promise<{ number: number; url: string }> {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues`, {
    method: 'POST',
    headers: githubHeaders(env.GITHUB_TOKEN!),
    body: JSON.stringify({
      title: req.title,
      body: req.body,
      labels: [`tipo:${req.kind}`, 'via:mesa'],
    }),
  });
  if (!res.ok) throw new Error(`github ${res.status}`);
  const data = (await res.json()) as { number?: number; html_url?: string };
  if (typeof data.number !== 'number' || !data.html_url) throw new Error('github: resposta inesperada');
  return { number: data.number, url: data.html_url };
}

function threadBody(req: FeedbackRequest, issue: { number: number; url: string }): string {
  const who = req.reporter ? `**${req.reporter}**` : 'alguém';
  return [
    `${who} relatou · \`${req.version}\``,
    '',
    req.summary,
    '',
    issueLinkLine(issue.url),
  ].join('\n');
}

/**
 * Best-effort: returns null when the bot is unconfigured or Discord refuses.
 * The issue already exists, so this never fails the request.
 */
export async function createThread(
  env: FeedbackEnv,
  req: FeedbackRequest,
  issue: { number: number; url: string },
): Promise<{ id: string; url: string } | null> {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_FORUM_CHANNEL_ID) return null;
  try {
    const res = await fetch(
      `https://discord.com/api/v10/channels/${env.DISCORD_FORUM_CHANNEL_ID}/threads`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
          'Content-Type': 'application/json',
          'User-Agent': 'mtg-runner-edge',
        },
        body: JSON.stringify({
          name: `#${issue.number} ${req.title}`.slice(0, THREAD_NAME_MAX),
          applied_tags: env.DISCORD_TAG_OPEN ? [env.DISCORD_TAG_OPEN] : undefined,
          message: { content: threadBody(req, issue), allowed_mentions: allowedMentions() },
        }),
      },
    );
    if (!res.ok) {
      edgeLog('feedback.discord-failed', { status: res.status });
      return null;
    }
    const data = (await res.json()) as { id?: string };
    if (!data.id) return null;
    const guild = env.DISCORD_GUILD_ID;
    return { id: data.id, url: guild ? `https://discord.com/channels/${guild}/${data.id}` : '' };
  } catch (e) {
    edgeLog('feedback.discord-failed', { error: e instanceof Error ? e.message : 'erro' });
    return null;
  }
}

/** Backlink so the deploy job can find the thread from the issue (Fase 2). */
export async function linkThread(
  env: FeedbackEnv,
  req: FeedbackRequest,
  issue: { number: number },
  thread: { id: string; url: string },
): Promise<void> {
  const link = thread.url ? `[thread no Discord](${thread.url})` : 'thread no Discord aberta';
  const body = `${req.body}\n\n${threadMarker(thread.id)}\n${link}`;
  try {
    await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues/${issue.number}`, {
      method: 'PATCH',
      headers: githubHeaders(env.GITHUB_TOKEN!),
      body: JSON.stringify({ body }),
    });
  } catch {
    /* backlink is a convenience; the issue and the thread both already exist */
  }
}

export interface FeedbackResult {
  issueNumber: number;
  issueUrl: string;
  threadUrl: string | null;
}

export async function queueFeedback(
  channel: string,
  token: string,
  req: FeedbackRequest,
): Promise<{ triageId: string }> {
  const form = new FormData();
  form.set('payload_json', JSON.stringify({
    content: `**Feedback do Mesão · ${req.kind}**\n${req.summary}`,
    allowed_mentions: allowedMentions(),
    flags: 4, // Suppress embeds for links supplied by the reporter.
    attachments: [{ id: 0, filename: 'relato.txt' }],
  }));
  const diagnostic = [req.title, `Versão: ${req.version}`, `Nome informado: ${req.reporter ?? '—'}`, '', req.body].join('\n');
  form.set('files[0]', new Blob([diagnostic], { type: 'text/plain; charset=utf-8' }), 'relato.txt');
  const res = await fetch(`https://discord.com/api/v10/channels/${channel}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bot ${token}`, 'User-Agent': 'Mesao Worker' },
    body: form,
  });
  if (!res.ok) throw new Error(`discord triage ${res.status}`);
  const data = (await res.json()) as { id?: string };
  if (typeof data.id !== 'string' || !/^\d+$/.test(data.id)) throw new Error('discord triage: unexpected response');
  return { triageId: data.id };
}

export async function fileFeedback(
  env: FeedbackEnv,
  req: FeedbackRequest,
): Promise<FeedbackResult> {
  const issue = await createIssue(env, req);
  const thread = await createThread(env, req, issue);
  if (thread) {
    await linkThread(env, req, issue, thread);
    // Votar é um clique: a reação do próprio bot já deixa o botão 👍 pronto (V1.6 fase 3, ADR-047).
    await reactStarter(env, thread.id);
  }
  return {
    issueNumber: issue.number,
    issueUrl: issue.url,
    threadUrl: thread?.url || null,
  };
}
