/**
 * Run by CI right after a green deploy on `develop` (V1.6 fase 2 + fase 4,
 * ADR-046 + ADR-048). Two things happen here, in order:
 *
 * 1. Calls the edge Worker's `POST /release`, which posts the notes to
 *    #novidades and closes the loop on every report fixed since the last
 *    announcement (comment + retag + ping — see `apps/edge/src/release.ts`).
 *    This script never touches `GITHUB_TOKEN`/`DISCORD_BOT_TOKEN` itself —
 *    those stay Worker secrets, same reasoning as ADR-044.
 * 2. Prepends an entry to `apps/desktop/public/changelog.json` and pushes it
 *    to `develop` — that push is what makes Cloudflare Pages rebuild the
 *    bundle with the new entry in it, which is what the app's "novidades"
 *    modal reads.
 *
 * The commit this script makes carries `[skip announce]`, which the CI job
 * checks for before running — otherwise the push would retrigger itself.
 * Individual subjects carrying this marker are also omitted by classifyNotes,
 * so a deliberately silent change stays out of future replayed ranges.
 *
 * "Since" for both the Discord/GitHub sweep and the git log range is the date
 * of the previous changelog entry — no separate state store, the changelog
 * file already remembers where the last run left off.
 *
 * `classifyNotes` (ADR-048) is what keeps the notes player-facing: only
 * `feat:`/`fix:` commit subjects survive, split into "highlights"/"fixes";
 * everything else (chore/refactor/docs/style/test/ci/build, or no
 * recognized prefix) is internal and never reaches #novidades or the app's
 * changelog modal.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CHANGELOG_PATH = resolve(ROOT, 'apps/desktop/public/changelog.json');
const MAX_ENTRIES = 30;
const MAX_NOTES = 20;

interface ChangelogEntry {
  version: string;
  date: string;
  highlights: string[];
  fixes: string[];
}

const CONVENTIONAL_RE = /^(\w+)(?:\([^)]*\))?!?:\s*(.+)$/;
const HIGHLIGHT_TYPES = new Set(['feat']);
const FIX_TYPES = new Set(['fix']);

/** Uppercase the first letter without changing acronyms or the rest of the text. */
export function sentenceCase(value: string): string {
  return value.replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase('pt-BR'));
}

/**
 * Only `feat:`/`fix:` subjects are player-facing (ADR-048) — everything else
 * (chore/refactor/docs/style/test/ci/build, or no recognized prefix) is
 * internal and gets dropped here, before it ever reaches Discord or the app.
 */
export function classifyNotes(subjects: string[]): { highlights: string[]; fixes: string[] } {
  const highlights: string[] = [];
  const fixes: string[] = [];
  for (const subject of subjects) {
    // A silent change must stay silent even if a later run replays its commit range.
    if (/\[skip announce\]/i.test(subject)) continue;
    const m = CONVENTIONAL_RE.exec(subject);
    if (!m) continue;
    const [, type, rest] = m;
    const text = sentenceCase(rest.trim());
    if (!text) continue;
    const kind = type.toLowerCase();
    if (HIGHLIGHT_TYPES.has(kind)) highlights.push(text);
    else if (FIX_TYPES.has(kind)) fixes.push(text);
  }
  return { highlights: highlights.slice(0, MAX_NOTES), fixes: fixes.slice(0, MAX_NOTES) };
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function isRealSha(sha: string): boolean {
  return /^[0-9a-f]{40}$/i.test(sha) && !/^0+$/.test(sha);
}

function readChangelog(): ChangelogEntry[] {
  if (!existsSync(CHANGELOG_PATH)) return [];
  try {
    const parsed = JSON.parse(readFileSync(CHANGELOG_PATH, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as ChangelogEntry[]) : [];
  } catch {
    return [];
  }
}

/**
 * Each player-facing announcement is a patch release. The changelog is the
 * state store for the announcement job, so it is also the safest source for
 * the next number: no hand-edited package version can leave every post at
 * v0.0.1 again.
 */
export function nextVersion(previous: string | undefined, fallback: string): string {
  const match = previous?.match(/^(\d+)\.(\d+)\.(\d+)(?:[+-].*)?$/);
  if (!match) return fallback;
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

function appVersion(sha: string, previous: string | undefined): string {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'apps/desktop/package.json'), 'utf8')) as {
    version?: string;
  };
  const base = nextVersion(previous, pkg.version ?? '0.0.0');
  return `${base}+${sha.slice(0, 7)}`;
}

/** Commit subjects since `before`, or the last few when there is no usable range (first run). */
function collectNotes(before: string, sha: string): string[] {
  const args = isRealSha(before)
    ? ['log', '--no-merges', '--pretty=format:%s', `${before}..${sha}`]
    : ['log', '--no-merges', '-n', String(MAX_NOTES), '--pretty=format:%s'];
  const out = git(...args);
  if (!out) return [];
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('chore: changelog da versão'))
    .slice(0, MAX_NOTES);
}

/**
 * Headers for `POST /release`, or null when this runner lacks a secret. The
 * proxy secret only gets past the Worker's HTTP gate — Pages holds it too —
 * so the route itself is authorized by `RELEASE_SECRET`, which only CI has.
 */
export function releaseHeaders(env: Record<string, string | undefined>): Record<string, string> | null {
  const proxySecret = env.EDGE_PROXY_SECRET;
  const releaseSecret = env.RELEASE_SECRET;
  if (!proxySecret || !releaseSecret) return null;
  return {
    'Content-Type': 'application/json',
    'X-Mesao-Proxy-Secret': proxySecret,
    'X-Mesao-Release-Secret': releaseSecret,
  };
}

async function postRelease(entry: ChangelogEntry, since: string): Promise<void> {
  const headers = releaseHeaders(process.env);
  if (!headers) {
    console.log('EDGE_PROXY_SECRET ou RELEASE_SECRET não configurado neste runner — pulando #novidades e o fechamento de issues.');
    return;
  }
  const edgeUrl = process.env.EDGE_URL?.trim() ||
    parseEnv(readFileSync(resolve(ROOT, 'apps/desktop/.env.production'), 'utf8')).VITE_EDGE_URL;
  if (!edgeUrl) {
    console.log('Worker de produção sem URL configurada. O changelog será atualizado localmente.');
    return;
  }
  try {
    const res = await fetch(new URL('/release', edgeUrl), {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({ ...entry, since }),
    });
    if (!res.ok) {
      console.error(`POST /release respondeu ${res.status} — changelog.json ainda vai ser escrito.`);
      return;
    }
    const data = (await res.json()) as { announced?: boolean; closed?: { issueNumber: number }[] };
    console.log(`#novidades: ${data.announced ? 'publicado' : 'pulado'}; issues fechadas notificadas: ${data.closed?.length ?? 0}`);
  } catch (e) {
    console.error(`falha ao chamar POST /release: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function main(): Promise<void> {
  const before = process.env.BEFORE_SHA ?? '';
  const sha = process.env.SHA || git('rev-parse', 'HEAD');

  const changelog = readChangelog();
  const since = changelog[0]?.date ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { highlights, fixes } = classifyNotes(collectNotes(before, sha));
  if (highlights.length === 0 && fixes.length === 0) {
    console.log('nada que interesse a quem joga desde o último anúncio — pulando.');
    return;
  }

  const entry: ChangelogEntry = {
    version: appVersion(sha, changelog[0]?.version),
    date: new Date().toISOString(),
    highlights,
    fixes,
  };

  await postRelease(entry, since);

  writeFileSync(CHANGELOG_PATH, JSON.stringify([entry, ...changelog].slice(0, MAX_ENTRIES), null, 2) + '\n');

  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  git('add', CHANGELOG_PATH);
  if (!git('status', '--porcelain', '--', CHANGELOG_PATH)) {
    console.log('changelog.json sem mudança — nada pra commitar.');
    return;
  }
  git('commit', '-m', `chore: changelog da versão ${entry.version} [skip announce]`);
  git('push', 'origin', 'HEAD:develop');
  console.log(`changelog.json atualizado para ${entry.version} e publicado em develop.`);
}

const isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
