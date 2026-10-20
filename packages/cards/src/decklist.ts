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

/** Archidekt category (`[Ramp]`) and foil/etched markers (`*F*`) trail the name. */
const TRAILING_MARKERS = /(\s*\[[^\]]*\])+\s*$|(\s*\*[A-Za-z]\*)+\s*$/g;

/** Archidekt puts the commander in a category: `[Commander{top}]`, `[Commander,Legendary]`. */
const COMMANDER_CATEGORY = /\[[^\]]*\bcommanders?\b[^\]]*\]/i;

/** `Name (SET) 123`, `Name (SET)` — the set code is 2-6 alphanumerics. */
const PRINTING = /^(.*\S)\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([A-Za-z0-9★-]+))?$/;

/** A header alone on its line, as Moxfield/Arena write it: `Commander`, `Deck:`, `Sideboard (10)`. */
const BARE_HEADER = /^(commanders?|comandantes?|deck|main|mainboard|sideboard|maybeboard|companion)\s*:?\s*(\(\d+\))?$/i;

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
    const m = /^(\d+)\s*x?\s+(.+)$/.exec(line);
    const count = m ? Number(m[1]) : 1;
    const body = m ? m[2]! : line;
    const tagged = COMMANDER_CATEGORY.test(body);
    if (tagged) sawSection = true;
    const rest = body.replace(TRAILING_MARKERS, '').trim();

    const printed = PRINTING.exec(rest);
    const name = (printed ? printed[1]! : rest).trim();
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
