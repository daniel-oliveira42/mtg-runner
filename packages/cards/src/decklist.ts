/**
 * Free-text decklist parsing (V1.4 I1, ADR-054). Pure: no `node:fs`/`node:sqlite`,
 * so it runs both in `scripts/build-deck.ts` (Node) and in the edge Worker
 * (`apps/edge`, resolving against D1 instead of the local sqlite file).
 *
 * Where the commander is, in order of precedence (the lobby hint lists the same):
 *
 * 1. Comment markers, the format `decks/*.txt` uses:
 *      // commander
 *      1 Aragorn, King of Gondor
 *      // deck
 *      7 Plains
 * 2. Bare section headers, as Moxfield/Arena export them: `Commander`, `Deck`,
 *    `Mainboard`… alone on a line. `Sideboard`, `Maybeboard` and `Companion`
 *    close what counts: their lines are not part of the deck.
 * 3. Archidekt's category on the card's own line: `1x Atraxa (…) 1 [Commander{top}]`.
 * 4. Neither of the above: one or two single copies on top, a blank line, then
 *    the rest. A first block of three lines, or with "7 Plains", stays in the deck.
 *
 * Exports from Moxfield/Archidekt name the printing the deck was built with
 * ("1 Sol Ring (LTR) 123", "1x Sol Ring (ltr) 123 [Ramp]"). That is the only
 * printing choice this project has (ADR-055), so the hint is kept instead of
 * discarded — see `fetchPrintingArt` in `printings.ts`.
 */

/** The printing a decklist line names, when it names one. */
export interface PrintHint {
  set: string;
  /** collector number; absent when the line names only a set */
  number?: string;
}

export interface ParsedLine {
  count: number;
  name: string;
  commander: boolean;
  print?: PrintHint;
}

// The text comes from anyone who can paste into the lobby, so nothing below may
// backtrack more than linearly on a long line (CWE-1333).

const SPACE = /\s/;

/** Where the run of whitespace that ends at `end` starts. */
function spaceRunStart(s: string, end: number): number {
  while (end > 0 && SPACE.test(s[end - 1]!)) end--;
  return end;
}

/**
 * Archidekt category (`[Ramp]`) and foil/etched markers (`*F*`) trail the name:
 * where they start, or `s.length` when there are none. Same cut as replacing
 * `/(\s*\[[^\]]*\])+\s*$|(\s*\*[A-Za-z]\*)+\s*$/g`, read from the end because
 * that regex retried every start position.
 */
function trailingMarkersStart(s: string): number {
  let start = s.length;
  let end = spaceRunStart(s, s.length);
  if (s[end - 1] === ']') {
    // Each `[…]` opens at the first `[` after the previous `]`.
    while (s[end - 1] === ']') {
      const close = end - 1;
      const open = s.indexOf('[', s.lastIndexOf(']', close - 1) + 1);
      if (open < 0 || open > close) break;
      start = end = spaceRunStart(s, open);
    }
  } else {
    while (end >= 3 && s[end - 1] === '*' && s[end - 3] === '*' && /[A-Za-z]/.test(s[end - 2]!)) {
      start = end = spaceRunStart(s, end - 3);
    }
  }
  return start;
}

const COMMANDER_WORD = /\bcommanders?\b/i;

/**
 * Archidekt puts the commander in a category: `[Commander{top}]`, `[Commander,Legendary]`.
 * Same answer as `/\[[^\]]*\bcommanders?\b[^\]]*\]/i`, one `]`-closed stretch at
 * a time because that regex rescanned the line from every `[`.
 */
function hasCommanderCategory(s: string): boolean {
  const closed = s.split(']');
  closed.pop(); // what follows the last `]` is in no category
  return closed.some((part) => {
    const open = part.indexOf('[');
    return open >= 0 && COMMANDER_WORD.test(part.slice(open));
  });
}

/** `Name (SET) 123`, `Name (SET)` — the set code is 2-6 alphanumerics. */
const PRINTING = /^(.*\S)\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([A-Za-z0-9★-]+))?$/;

/** A header alone on its line, as Moxfield/Arena write it: `Commander`, `Deck:`, `Sideboard (10)`. */
const BARE_HEADER = /^(commanders?|comandantes?|deck|main|mainboard|sideboard|maybeboard|companion)\s*(?::\s*)?(\(\d+\))?$/i;

/**
 * "4 Lightning Bolt", "4x Lightning Bolt", "4 x Lightning Bolt". On a trimmed
 * line this matches exactly what `/^(\d+)\s*x?\s+(.+)$/` did; the name has to
 * start at a non-space so the spaces around the `x` split only one way.
 */
const COUNT = /^(\d+)(?:\s*x)?\s+(\S.*)$/;

/**
 * A multi-faced card's name as the card index spells it: "Front // Back".
 * Moxfield exports "Front / Back", others drop the spaces ("Front//Back").
 * No single-faced card has a slash in its name. Linear: a `/` run, then trim.
 */
export function canonicalFaceName(name: string): string {
  if (!name.includes('/')) return name;
  const parts = name.split('/');
  // "A / B" splits in two, "A // B" or "A//B" in three with an empty middle
  if (parts.length === 2 || (parts.length === 3 && parts[1]!.trim() === '')) {
    const front = parts[0]!.trim();
    const back = parts[parts.length - 1]!.trim();
    if (front && back) return `${front} // ${back}`;
  }
  return name;
}

type Section = 'commander' | 'deck' | 'skip';

function sectionOf(marker: string): Section | null {
  const m = marker.toLowerCase();
  if (m.startsWith('comandante') || m.startsWith('commander')) return 'commander';
  if (m.startsWith('deck') || m.startsWith('main')) return 'deck';
  if (m.startsWith('sideboard') || m.startsWith('maybeboard') || m.startsWith('companion')) return 'skip';
  return null;
}

/** Most commanders a list names on top of a blank line (partner pairs). */
const TOP_BLOCK_COMMANDERS = 2;

export function parseDecklist(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  const blockOf: number[] = [];
  let section: Section = 'deck';
  let sawSection = false;
  let block = 0;
  let blockHasCards = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (blockHasCards) block++;
      blockHasCards = false;
      continue;
    }
    const comment = line.startsWith('//') || line.startsWith('#');
    if (comment || BARE_HEADER.test(line)) {
      const next = sectionOf(comment ? line.replace(/^[/#]+\s*/, '') : line);
      if (next) {
        section = next;
        sawSection = true;
      }
      continue;
    }
    if (section === 'skip') continue;

    // "4 Lightning Bolt", "4x Lightning Bolt" or just "Lightning Bolt"
    const m = COUNT.exec(line);
    const count = m ? Number(m[1]) : 1;
    const body = m ? m[2]! : line;
    const tagged = hasCommanderCategory(body);
    if (tagged) sawSection = true;
    const rest = body.slice(0, trailingMarkersStart(body)).trim();

    const printed = PRINTING.exec(rest);
    const name = canonicalFaceName((printed ? printed[1]! : rest).trim());
    if (!name) continue;
    const print: PrintHint | undefined = printed
      ? { set: printed[2]!.toUpperCase(), ...(printed[3] ? { number: printed[3] } : {}) }
      : undefined;
    out.push({ count, name, commander: tagged || section === 'commander', ...(print ? { print } : {}) });
    blockOf.push(block);
    blockHasCards = true;
  }

  if (!sawSection) {
    const top = out.filter((_, i) => blockOf[i] === 0);
    const more = blockOf.some((b) => b > 0);
    if (more && top.length <= TOP_BLOCK_COMMANDERS && top.every((e) => e.count === 1)) {
      for (const e of top) e.commander = true;
    }
  }
  return out;
}
