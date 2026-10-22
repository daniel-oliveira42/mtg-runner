/**
 * What every bot post to Discord shares (ADR-044).
 *
 * The issue → thread backlink. `linkThread` appends it to
 * the issue body after the thread exists; `/release` and the vote tally read
 * it back to find where to post. The rest of that body is the player's own
 * text, so a marker typed into a report is stripped on the way in, and a
 * reader trusts only the last marker — the one the Worker appended.
 */
const MARKER_RE = /<!--\s*discord-thread:\s*(\d+)\s*-->/g;

export function threadMarker(threadId: string): string {
  return `<!-- discord-thread: ${threadId} -->`;
}

export function threadIdOf(body: string): string | null {
  let last: string | null = null;
  for (const m of body.matchAll(MARKER_RE)) last = m[1]!;
  return last;
}

/** Report text with any look-alike backlink removed. */
export function stripThreadMarkers(text: string): string {
  return text.replace(/<!--\s*discord-thread\b[^>]*-->/gi, '');
}

/**
 * Bot messages carry text from the table (titles, nicknames, summaries), so
 * none of it may ping: no @everyone/@here, no role, no person — except the
 * user ids the Worker itself chose to mention.
 */
export function allowedMentions(users: string[] = []): { parse: never[]; users: string[] } {
  return { parse: [], users };
}
