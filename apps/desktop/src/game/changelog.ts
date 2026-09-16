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
  /** feat: commits — "✨ novidades" (ADR-048) */
  highlights: string[];
  /** fix: commits — "🛠️ correções" (ADR-048) */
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

export async function fetchChangelog(): Promise<ChangelogEntry[]> {
  try {
    const res = await fetch('/changelog.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as ChangelogEntry[]) : [];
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
