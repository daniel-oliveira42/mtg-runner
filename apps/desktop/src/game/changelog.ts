/**
 * "Novidades" modal data (V1.6 fase 2, ADR-046): `changelog.json` is a static
 * file in the Pages bundle — CI (`scripts/announce-release.ts`) prepends an
 * entry and pushes it after every announced deploy, so there is no Worker
 * round-trip to see it. The app just diffs it against the last version the
 * browser acknowledged.
 */
const SEEN_KEY = 'mesao.seenVersion';
const FALLBACK_UNSEEN = 5;

export interface ChangelogEntry {
  version: string;
  date: string;
  /** feat: commits — "Novidades" (ADR-048) */
  highlights: string[];
  /** fix: commits — "Correções" (ADR-048) */
  fixes: string[];
  compareUrl: string | null;
}

/** `0.0.1+de43643` → `v0.0.1` — the SHA suffix keeps entries unique for `seenVersion`, never shown (ADR-048). */
export function displayVersion(version: string): string {
  return `v${version.split('+')[0]}`;
}

export function seenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

export function markSeen(version: string): void {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {
    /* private mode — the modal just reappears next launch */
  }
}

function sentenceCase(value: string): string {
  return value.replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase('pt-BR'));
}

/** Older files still had `notes`; a missing array must not crash the landing (ADR-048). */
function normalizeEntry(raw: unknown): ChangelogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.version !== 'string' || typeof e.date !== 'string') return null;
  const highlights = Array.isArray(e.highlights)
    ? e.highlights.filter((n): n is string => typeof n === 'string').map(sentenceCase)
    : Array.isArray(e.notes)
      ? e.notes.filter((n): n is string => typeof n === 'string').map(sentenceCase)
      : [];
  const fixes = Array.isArray(e.fixes)
    ? e.fixes.filter((n): n is string => typeof n === 'string').map(sentenceCase)
    : [];
  return {
    version: e.version,
    date: e.date,
    highlights,
    fixes,
    compareUrl: typeof e.compareUrl === 'string' ? e.compareUrl : null,
  };
}

export async function fetchChangelog(): Promise<ChangelogEntry[]> {
  try {
    const res = await fetch('/changelog.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? data.map(normalizeEntry).filter((e): e is ChangelogEntry => e !== null) : [];
  } catch {
    return [];
  }
}

/**
 * Entries newer than what this browser last acknowledged, newest first.
 * A never-seen browser only gets the latest one — dumping the whole history
 * on someone's very first launch would just be noise.
 */
export function unseenEntries(entries: ChangelogEntry[], seen: string | null): ChangelogEntry[] {
  if (entries.length === 0) return [];
  if (seen === null) return entries.slice(0, 1);
  const idx = entries.findIndex((e) => e.version === seen);
  if (idx === 0) return [];
  return entries.slice(0, idx === -1 ? FALLBACK_UNSEEN : idx);
}
