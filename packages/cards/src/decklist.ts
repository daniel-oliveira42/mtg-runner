/**
 * Free-text decklist parsing (V1.4 I1, ADR-054) — the `// commander` / `N Nome`
 * format already used by `decks/*.txt`. Pure: no `node:fs`/`node:sqlite`, so it
 * runs both in `scripts/build-deck.ts` (Node) and in the edge Worker
 * (`apps/edge`, resolving against D1 instead of the local sqlite file).
 *
 * Decklist format (comments double as section markers):
 *   // commander
 *   1 Aragorn, King of Gondor
 *   // deck
 *   7 Plains
 *   1 Sol Ring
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

/** `Name (SET) 123`, `Name (SET)` — the set code is 2-6 alphanumerics. */
const PRINTING = /^(.*\S)\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([A-Za-z0-9★-]+))?$/;

export function parseDecklist(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  let commander = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('//') || line.startsWith('#')) {
      const marker = line.replace(/^[/#]+\s*/, '').toLowerCase();
      if (marker.startsWith('comandante') || marker.startsWith('commander')) commander = true;
      else if (marker.startsWith('deck') || marker.startsWith('main')) commander = false;
      continue;
    }
    // "4 Lightning Bolt", "4x Lightning Bolt" or just "Lightning Bolt"
    const m = /^(\d+)\s*x?\s+(.+)$/.exec(line);
    const count = m ? Number(m[1]) : 1;
    const rest = (m ? m[2]! : line).replace(TRAILING_MARKERS, '').trim();

    const printed = PRINTING.exec(rest);
    const name = (printed ? printed[1]! : rest).trim();
    if (!name) continue;
    const print: PrintHint | undefined = printed
      ? { set: printed[2]!.toUpperCase(), ...(printed[3] ? { number: printed[3] } : {}) }
      : undefined;
    out.push({ count, name, commander, ...(print ? { print } : {}) });
  }
  return out;
}
