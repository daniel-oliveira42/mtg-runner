/**
 * Decklist → deck bundle.   `pnpm cards:deck [decks/<name>.txt ...]`
 *
 * Reads data/cards.sqlite, resolves every card by name, writes
 * apps/desktop/src/decks/<name>.json. `art` is the Scryfall CDN URL already
 * stored on the printing — the browser lazy-loads it. No local JPEG cache:
 * WotC art does not belong in the repo or the Cloudflare dist (ADR-011).
 *
 * With no args, exports every decks/*.txt.
 *
 * Decklist format (comments double as section markers):
 *   // commander
 *   1 Aragorn, King of Gondor
 *   // deck
 *   7 Plains
 *   1 Sol Ring
 */
import { mkdirSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectTokenSpecs, tokenOracleId, type CardDefinition, type DeckEntry, type OracleId } from '@mtg-runner/engine';
import { getCardByName, getDefinition, getPrinting, openDatabase, type Db } from '../packages/cards/src/db';
import { TOKEN_ART } from '../packages/cards/src/tokenArt';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');
const BUNDLE_DIR = resolve(ROOT, 'apps/desktop/src/decks');
const LIST_DIR = resolve(ROOT, 'decks');

interface ParsedLine {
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

function decklistPaths(argv: string[]): string[] {
  if (argv.length) return argv.map((p) => resolve(ROOT, p));
  return readdirSync(LIST_DIR)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .map((f) => resolve(LIST_DIR, f));
}

function exportDeck(db: Db, listPath: string): void {
  const deckName = basename(listPath, extname(listPath));
  const entries = parseDecklist(readFileSync(listPath, 'utf8'));

  const cards: DeckEntry[] = [];
  const commanders: OracleId[] = [];
  const defs = new Map<OracleId, CardDefinition>();
  const art: Record<OracleId, string> = {};
  const artBack: Record<OracleId, string> = {};
  const missing: string[] = [];

  for (const e of entries) {
    const row = getCardByName(db, e.name);
    if (!row) {
      missing.push(e.name);
      continue;
    }
    const def = getDefinition(db, row.oracleId);
    if (!def) {
      missing.push(e.name);
      continue;
    }
    defs.set(row.oracleId, def);
    if (row.imageUrl) art[row.oracleId] = row.imageUrl;
    if (row.imageUrlBack) artBack[row.oracleId] = row.imageUrlBack;
    if (e.commander) commanders.push(row.oracleId);
    else cards.push({ oracleId: row.oracleId, count: e.count, ...(row.printId ? { printId: row.printId } : {}) });
  }

  if (missing.length) {
    console.error(`${deckName}: cartas não encontradas no banco:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }

  // Fichas (ADR-053): toda ficha que os scripts/atalhos do deck podem criar,
  // com arte curada de propósito em `packages/cards/src/tokenArt.ts`.
  const tokensMissingArt: string[] = [];
  for (const def of defs.values()) {
    for (const spec of collectTokenSpecs(def)) {
      const id = tokenOracleId(spec);
      if (art[id]) continue;
      const entry = TOKEN_ART[id];
      const printing = entry ? getPrinting(db, entry.printId) : null;
      if (printing?.imageUrl) art[id] = printing.imageUrl;
      else tokensMissingArt.push(`${spec.name} (${id})`);
    }
  }

  const isLand = (d: CardDefinition) => d.faces[0]?.types.includes('Land') ?? false;
  const nonland = [...defs.values()].filter((d) => !isLand(d));
  const scripted = nonland.filter((d) => !!d.faces[0]?.script && !d.faces[0]?.script.manualOnly);
  const total = cards.reduce((n, c) => n + c.count, 0) + commanders.length;

  const commanderDef = commanders[0] ? defs.get(commanders[0]) : undefined;
  const bundle = {
    name: commanderDef?.faces[0]?.name ?? commanderDef?.name ?? deckName,
    list: { cards, ...(commanders.length ? { commanders } : {}) },
    defs: [...defs.values()],
    art,
    ...(Object.keys(artBack).length ? { artBack } : {}),
    stats: { total, distinct: defs.size, scripted: scripted.length, unscripted: nonland.length - scripted.length },
  };

  mkdirSync(BUNDLE_DIR, { recursive: true });
  const out = resolve(BUNDLE_DIR, `${deckName}.json`);
  writeFileSync(out, `${JSON.stringify(bundle, null, 2)}\n`);

  console.log(`${deckName}: ${total} cartas (${defs.size} distintas), comandante: ${commanders.length}`);
  console.log(`  não-terrenos scriptados: ${scripted.length}/${nonland.length}  (o bot só conjura os scriptados)`);
  if (tokensMissingArt.length) console.log(`  fichas sem arte curada: ${tokensMissingArt.join(', ')}`);
  console.log(`  bundle: ${out}`);
}

function main(): void {
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);
  const paths = decklistPaths(process.argv.slice(2));
  if (!paths.length) throw new Error('nenhuma decklist em decks/*.txt');

  const db: Db = openDatabase(DB_PATH);
  try {
    for (const listPath of paths) exportDeck(db, listPath);
  } finally {
    db.close();
  }
}

main();
