import { tr } from '../i18n';
/**
 * Build playtest feedback (bugs, rules, UI, suggestions) and file it through the
 * edge Worker, which opens a GitHub issue and mirrors it into the Discord forum
 * (ADR-044). Only client-visible diagnostics — never GameState or other hands.
 */
import type { GameEvent, Seat, Target } from '@mtg-runner/engine';
import { describeEvent } from '../ui/format';
import { edgeHttpBase } from './edgeBase';

export const APP_VERSION = __APP_VERSION__;

export const REPORT_KINDS = ['bug', 'regra', 'ui', 'sugestão'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_KIND_LABEL: Record<ReportKind, string> = {
  bug: 'bug',
  get regra() { return tr("regra"); },
  ui: 'UI',
  get sugestão() { return tr("sugestão"); },
};

const LOG_LINES = 40;
// Each part is capped on its own so the issue body can never be cut mid-`<details>`.
const TITLE_MAX = 240;
const WHAT_MAX = 20_000;
const ERROR_MAX = 4_000;
const LOG_MAX = 12_000;
// Discord messages cap at 2000; leave room for the header and the issue link.
const SUMMARY_MAX = 1_200;

export interface ReportContext {
  mode: 'solo' | 'network' | null;
  seat: Seat | null;
  error: string | null;
  log: GameEvent[];
  /** solo only — an online seat never learns the room's seed */
  seed?: number | null;
  /** Already resolved using the reporting seat's projected views. */
  diagnosticLines?: readonly string[];
  /** optional seat name for log lines */
  nameOf?: (seat: Seat) => string;
}

export interface ReportInput {
  kind: ReportKind;
  /** free-text description — required before send */
  what: string;
  /** who is reporting, so the fix can be announced back to them */
  reporter?: string;
  context: ReportContext;
}

/** What the edge Worker needs to open the issue and the forum thread. */
export interface FeedbackPayload {
  kind: ReportKind;
  title: string;
  /** markdown issue body, diagnostics already folded into `<details>` */
  body: string;
  /** free text alone, for the Discord thread — the log never goes there */
  summary: string;
  reporter: string | null;
  version: string;
}

export interface BuiltReport {
  payload: FeedbackPayload;
  /** flat markdown for the clipboard fallback — no HTML, pasteable into a chat */
  markdown: string;
  seed: number | null;
  logText: string;
}

export function formatLogLines(
  log: GameEvent[],
  nameOf: (seat: Seat) => string = (s) => tr("assento {0}", [s]),
  targetName: (t: Target) => string = (t) =>
    t.kind === 'player' ? nameOf(t.seat) : `#${t.objectId}`,
  limit = LOG_LINES,
): string {
  const lines: string[] = [];
  for (let i = log.length - 1; i >= 0 && lines.length < limit; i--) {
    const text = describeEvent(log[i]!, nameOf, targetName);
    if (text) lines.push(text);
  }
  return lines.reverse().join('\n');
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

function titleOf(kind: ReportKind, what: string): string {
  const label = REPORT_KIND_LABEL[kind];
  const clip = what.trim().replace(/\s+/g, ' ').slice(0, 60);
  return truncate(clip ? `[${label}] ${clip}` : `[${label}]`, TITLE_MAX);
}

function fence(body: string): string {
  return '```\n' + body + '\n```';
}

/** Pure: assemble the issue payload plus flat markdown for the clipboard. */
export function buildFeedback(input: ReportInput): BuiltReport {
  const { kind, what, reporter, context } = input;
  const seed = context.mode === 'solo' ? context.seed ?? null : null;
  const nameOf = context.nameOf ?? ((s: Seat) => tr("assento {0}", [s]));
  const logText = truncate(context.diagnosticLines === undefined ? formatLogLines(context.log, nameOf) :
    context.diagnosticLines.slice(-LOG_LINES).join('\n'), LOG_MAX);
  const text = truncate(what.trim() || tr("(sem descrição)"), WHAT_MAX);
  const error = context.error ? truncate(context.error, ERROR_MAX) : null;
  const who = reporter?.trim() || null;

  const facts = [
    tr("- tipo: {0}", [REPORT_KIND_LABEL[kind]]),
    tr("- versão: `{0}`", [APP_VERSION]),
    tr("- modo: {0}", [context.mode ?? 'lobby']),
    context.seat !== null ? tr("- assento: {0}", [context.seat]) : null,
    seed !== null ? `- seed: \`${seed}\`` : null,
    who ? tr("- quem: {0}", [who]) : null,
  ].filter((l): l is string => l !== null);

  const annex = [
    ...facts,
    error ? tr("\n**erro na mesa**\n\n{0}", [fence(error)]) : null,
    logText ? tr("\n**últimos eventos**\n\n{0}", [fence(logText)]) : null,
  ].filter((l): l is string => l !== null);

  const body = [text, '', '<details>', tr("<summary>diagnóstico</summary>"), '', ...annex, '', '</details>'].join('\n');

  const markdown = [`**[${REPORT_KIND_LABEL[kind]}]** ${text}`, '', ...annex].join('\n');

  return {
    payload: {
      kind,
      title: titleOf(kind, what),
      body,
      summary: truncate(text, SUMMARY_MAX),
      reporter: who,
      version: APP_VERSION,
    },
    markdown,
    seed,
    logText,
  };
}

export type SendResult =
  | { ok: true; issueNumber: number; issueUrl: string; threadUrl: string | null }
  | { ok: true; triageId: string }
  | { ok: false; error: string; copied: boolean };

function errorFor(status: number): string {
  if (status === 429) return tr("muitos relatos seguidos — espere alguns minutos");
  if (status === 401 || status === 302) return tr("sessão do Access expirou — abra a mesa de novo");
  if (status === 501) return tr("o servidor de feedback não está configurado");
  return tr("servidor respondeu {0}", [status]);
}

async function withClipboard(error: string, markdown: string): Promise<SendResult> {
  return { ok: false, error, copied: await copyMarkdown(markdown) };
}

/**
 * POST the report to the edge Worker. On any failure copies the markdown so the
 * report is never lost — the table may be mid-game and the text unrepeatable.
 */
export async function postFeedback(
  payload: FeedbackPayload,
  markdown: string,
): Promise<SendResult> {
  const base = edgeHttpBase();
  if (!base) return withClipboard(tr("feedback não configurado neste build"), markdown);
  try {
    const res = await fetch(`${base}/feedback`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return withClipboard(errorFor(res.status), markdown);
    const data = (await res.json()) as {
      issueNumber?: number;
      issueUrl?: string;
      threadUrl?: string | null;
      triageId?: string;
    };
    if (typeof data.triageId === 'string' && /^\d+$/.test(data.triageId)) {
      return { ok: true, triageId: data.triageId };
    }
    if (typeof data.issueNumber !== 'number' || !data.issueUrl) {
      return withClipboard(tr("resposta inesperada do servidor"), markdown);
    }
    return {
      ok: true,
      issueNumber: data.issueNumber,
      issueUrl: data.issueUrl,
      threadUrl: data.threadUrl ?? null,
    };
  } catch (e) {
    return withClipboard(e instanceof Error ? e.message : String(e), markdown);
  }
}

export async function copyMarkdown(markdown: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(markdown);
    return true;
  } catch {
    return false;
  }
}
