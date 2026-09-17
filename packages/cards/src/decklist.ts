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
 */
export interface ParsedLine {
  count: number;
  name: string;
  commander: boolean;
}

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
    const name = (m ? m[2]! : line).replace(/\s*\(.*?\)\s*$/, '').trim();
    if (name) out.push({ count, name, commander });
  }
  return out;
}
