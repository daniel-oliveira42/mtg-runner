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

/**
 * A look-alike backlink opener and everything up to the next `>`. Only a run
 * that closes with `-->` is a backlink; the others are matched too so the scan
 * skips them whole. An opener inside that run would end at the same `>` and
 * fail the same way, so skipping it changes nothing but keeps the scan linear
 * on text with no `>`.
 */
const LOOKALIKE_RE = /<!--\s*discord-thread\b([^>]*)(>?)/gi;

function isBacklink(tail: string, close: string): boolean {
  return close === '>' && tail.endsWith('--');
}

/** Report text with any look-alike backlink removed. */
export function stripThreadMarkers(text: string): string {
  const out = text.replace(LOOKALIKE_RE, (run: string, tail: string, close: string) =>
    isBacklink(tail, close) ? '' : run,
  );
  // Removing one backlink can splice its neighbours into another
  // (`<<!-- discord-thread -->!-- discord-thread: 1 -->`). Stripping again would
  // cost a pass per nesting level, so such text instead has every comment opener
  // escaped, which leaves nothing a reader can take for a backlink.
  for (const m of out.matchAll(LOOKALIKE_RE)) {
    if (isBacklink(m[1]!, m[2]!)) return out.replaceAll('<!--', '&lt;!--');
  }
  return out;
}

/**
 * Bot messages carry text from the table (titles, nicknames, summaries), so
 * none of it may ping: no @everyone/@here, no role, no person — except the
 * user ids the Worker itself chose to mention.
 */
export function allowedMentions(users: string[] = []): { parse: never[]; users: string[] } {
  return { parse: [], users };
}

/**
 * Last line of the starter post `createThread` writes: it names the one issue
 * the forum thread was opened for. A backlink sits in an issue body the player
 * wrote most of, so `/release` and the vote tally read this line back before
 * trusting that a backlinked thread belongs to the issue at hand.
 */
export function issueLinkLine(issueUrl: string): string {
  return `acompanhe em ${issueUrl}`;
}

/** Whether a starter message was written for exactly this issue — `/issues/2` never matches `/issues/20`. */
export function isStarterFor(content: unknown, issueUrl: string): boolean {
  if (typeof content !== 'string' || !issueUrl) return false;
  const last = content.trimEnd().split('\n').pop() ?? '';
  return last.trim() === issueLinkLine(issueUrl);
}
