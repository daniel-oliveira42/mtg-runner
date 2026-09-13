/**
 * Build and send playtest feedback (bugs, rules, UI, suggestions) to a Discord
 * webhook. Only client-visible diagnostics — never GameState or other hands.
 */
import type { GameEvent, Seat, Target } from '@mtg-runner/engine';
import { describeEvent } from '../ui/format';

export const APP_VERSION = '0.0.1';

export const REPORT_KINDS = ['bug', 'regra', 'ui', 'sugestão'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_KIND_LABEL: Record<ReportKind, string> = {
  bug: 'bug',
  regra: 'regra',
  ui: 'UI',
  sugestão: 'sugestão',
};

const WEBHOOK_STORAGE_KEY = 'mtg-runner.discordWebhook';
const DISCORD_FIELD_MAX = 1024;
const DISCORD_DESC_MAX = 4096;
const LOG_LINES = 40;

export interface ReportContext {
  mode: 'solo' | 'network' | null;
  seat: Seat | null;
  error: string | null;
  log: GameEvent[];
  /** optional seat name for log lines */
  nameOf?: (seat: Seat) => string;
}

export interface ReportInput {
  kind: ReportKind;
  /** free-text description — required before send */
  what: string;
  name?: string;
  context: ReportContext;
}

export interface DiscordEmbed {
  title: string;
  description: string;
  color: number;
  fields: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
}

export interface DiscordWebhookBody {
  content?: string;
  embeds: DiscordEmbed[];
}

export interface BuiltReport {
  body: DiscordWebhookBody;
  /** plain markdown for clipboard fallback */
  markdown: string;
  seed: number | null;
  logText: string;
}

const KIND_COLOR: Record<ReportKind, number> = {
  bug: 0xe74c3c,
  regra: 0xf39c12,
  ui: 0x3498db,
  sugestão: 0x2ecc71,
};

export function seedFromLog(log: GameEvent[]): number | null {
  for (const e of log) {
    if (e.type === 'gameStarted') return e.seed;
  }
  return null;
}

export function formatLogLines(
  log: GameEvent[],
  nameOf: (seat: Seat) => string = (s) => `assento ${s}`,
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
  return clip ? `[${label}] ${clip}` : `[${label}]`;
}

/** Pure: assemble Discord embed + markdown clipboard text. */
export function buildBugReport(input: ReportInput): BuiltReport {
  const { kind, what, name, context } = input;
  const seed = seedFromLog(context.log);
  const nameOf = context.nameOf ?? ((s: Seat) => `assento ${s}`);
  const logText = formatLogLines(context.log, nameOf);
  const description = truncate(what.trim() || '(sem descrição)', DISCORD_DESC_MAX);

  const fields: DiscordEmbed['fields'] = [
    { name: 'tipo', value: REPORT_KIND_LABEL[kind], inline: true },
    { name: 'versão', value: APP_VERSION, inline: true },
    {
      name: 'modo',
      value: context.mode ?? 'lobby',
      inline: true,
    },
  ];
  if (context.seat !== null) {
    fields.push({ name: 'assento', value: String(context.seat), inline: true });
  }
  if (seed !== null) {
    fields.push({ name: 'seed', value: String(seed), inline: true });
  }
  if (name?.trim()) {
    fields.push({ name: 'quem', value: name.trim(), inline: true });
  }
  if (context.error) {
    fields.push({ name: 'erro na mesa', value: truncate(context.error, DISCORD_FIELD_MAX) });
  }
  if (logText) {
    fields.push({
      name: 'últimos eventos',
      value: truncate('```\n' + logText + '\n```', DISCORD_FIELD_MAX),
    });
  }

  const body: DiscordWebhookBody = {
    embeds: [
      {
        title: truncate(titleOf(kind, what), 256),
        description,
        color: KIND_COLOR[kind],
        fields,
        footer: { text: 'mtg-runner feedback' },
      },
    ],
  };

  const markdown = [
    `**[${REPORT_KIND_LABEL[kind]}]** ${what.trim()}`,
    name?.trim() ? `quem: ${name.trim()}` : null,
    `versão: ${APP_VERSION}`,
    `modo: ${context.mode ?? 'lobby'}`,
    context.seat !== null ? `assento: ${context.seat}` : null,
    seed !== null ? `seed: ${seed}` : null,
    context.error ? `erro: ${context.error}` : null,
    logText ? `\núltimos eventos:\n\`\`\`\n${logText}\n\`\`\`` : null,
  ]
    .filter(Boolean)
    .join('\n');

  return { body, markdown, seed, logText };
}

export function envWebhookUrl(): string | null {
  const v = import.meta.env.VITE_DISCORD_WEBHOOK_URL;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function loadStoredWebhookUrl(): string | null {
  try {
    const v = localStorage.getItem(WEBHOOK_STORAGE_KEY);
    return v?.trim() || null;
  } catch {
    return null;
  }
}

export function saveStoredWebhookUrl(url: string): void {
  try {
    localStorage.setItem(WEBHOOK_STORAGE_KEY, url.trim());
  } catch {
    /* ignore quota / private mode */
  }
}

export function resolveWebhookUrl(override?: string): string | null {
  const fromOverride = override?.trim();
  if (fromOverride) return fromOverride;
  return envWebhookUrl() ?? loadStoredWebhookUrl();
}

/** Path-only form of a Discord webhook URL, for the Vite dev proxy. */
export function webhookProxyPath(url: string): string | null {
  const m = url.match(/^https:\/\/discord\.com\/api\/webhooks\/(.+)$/i);
  if (!m) return null;
  return `/__discord_webhook/${m[1]}`;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export type SendResult =
  | { ok: true }
  | { ok: false; error: string; copied: boolean };

/**
 * POST the report. In Tauri uses plugin-http (no CORS). In Vite browser uses
 * the `/__discord_webhook` proxy. On failure copies markdown and reports it.
 */
export async function postWebhook(
  url: string,
  body: DiscordWebhookBody,
  markdown: string,
): Promise<SendResult> {
  try {
    if (isTauri()) {
      const { fetch } = await import('@tauri-apps/plugin-http');
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Discord ${res.status}`);
      return { ok: true };
    }

    const proxy = webhookProxyPath(url);
    const target = proxy ?? url;
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Discord ${res.status}`);
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    let copied = false;
    try {
      await navigator.clipboard.writeText(markdown);
      copied = true;
    } catch {
      /* clipboard may be denied */
    }
    return { ok: false, error, copied };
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
