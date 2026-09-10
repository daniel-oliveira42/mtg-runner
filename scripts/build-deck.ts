/**
 * Decklist → deck bundle.   `pnpm cards:deck decks/<name>.txt`
 *
 * Reads data/cards.sqlite, resolves every card by name, writes
 * apps/desktop/src/decks/<name>.json and caches each printing's art into
 * apps/desktop/public/cards/<print_id>.jpg.
 *
 * Images are fetched at most ~8/s with a real User-Agent, and a file already on
 * disk is never fetched again — that is the whole point of a local cache
 * (Scryfall asks for <=10 req/s; being a good citizen is what lets this exist).
 *
 * Decklist format (comments double as section markers):
 *   // commander
 *   1 Terrian, World Tyrant
 *   // deck
 *   37 Forest
 *   1 Grizzly Bears
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CardDefinition, DeckEntry, OracleId } from '@mtg-runner/engine';
import { getCardByName, getDefinition, openDatabase, type Db } from '../packages/cards/src/db';

const UA = 'mtg-runner/0.0.1 (local playtest tool; contact via github)';
const IMAGE_GAP_MS = 125; // ~8 req/s

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');
const BUNDLE_DIR = resolve(ROOT, 'apps/desktop/src/decks');
const IMAGE_DIR = resolve(ROOT, 'apps/desktop/public/cards');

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cacheImage(url: string, printId: string): Promise<string | null> {
  const ext = extname(new URL(url).pathname) || '.jpg';
  const file = `${printId}${ext}`;
  const path = resolve(IMAGE_DIR, file);
  if (existsSync(path) && statSync(path).size > 0) return file; // already cached
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) {
    console.warn(`  arte ${printId}: HTTP ${res.status}`);
    return null;
  }
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  await sleep(IMAGE_GAP_MS);
  return file;
}

async function main(): Promise<void> {
  const listPath = process.argv[2];
  if (!listPath) throw new Error('uso: pnpm cards:deck decks/<nome>.txt');
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);

  const deckName = basename(listPath, extname(listPath));
  const entries = parseDecklist(readFileSync(resolve(ROOT, listPath), 'utf8'));
  const db: Db = openDatabase(DB_PATH);

  const cards: DeckEntry[] = [];
  const commanders: OracleId[] = [];
  const defs = new Map<OracleId, CardDefinition>();
  const printOf = new Map<OracleId, { printId: string; imageUrl: string | null }>();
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
    if (row.printId) printOf.set(row.oracleId, { printId: row.printId, imageUrl: row.imageUrl });
    if (e.commander) commanders.push(row.oracleId);
    else cards.push({ oracleId: row.oracleId, count: e.count, ...(row.printId ? { printId: row.printId } : {}) });
  }

  if (missing.length) {
    console.error(`cartas não encontradas no banco:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }

  mkdirSync(IMAGE_DIR, { recursive: true });
  mkdirSync(BUNDLE_DIR, { recursive: true });

  const art: Record<OracleId, string> = {};
  let fetched = 0;
  for (const [oracleId, p] of printOf) {
    if (!p.imageUrl) continue;
    const before = existsSync(resolve(IMAGE_DIR, `${p.printId}.jpg`));
    const file = await cacheImage(p.imageUrl, p.printId);
    if (file) {
      art[oracleId] = file;
      if (!before) fetched++;
    }
    process.stdout.write(`\r  arte: ${Object.keys(art).length}/${printOf.size} (${fetched} baixadas agora)`);
  }
  process.stdout.write('\n');

  const isLand = (d: CardDefinition) => d.faces[0]?.types.includes('Land') ?? false;
  const nonland = [...defs.values()].filter((d) => !isLand(d));
  const scripted = nonland.filter((d) => !!d.faces[0]?.script);
  const total = cards.reduce((n, c) => n + c.count, 0) + commanders.length;

  const bundle = {
    name: deckName,
    list: { cards, ...(commanders.length ? { commanders } : {}) },
    defs: [...defs.values()],
    art,
    stats: { total, distinct: defs.size, scripted: scripted.length, unscripted: nonland.length - scripted.length },
  };

  const out = resolve(BUNDLE_DIR, `${deckName}.json`);
  writeFileSync(out, `${JSON.stringify(bundle, null, 2)}\n`);
  db.close();

  console.log(`${deckName}: ${total} cartas (${defs.size} distintas), comandante: ${commanders.length}`);
  console.log(`  não-terrenos scriptados: ${scripted.length}/${nonland.length}  (o bot só conjura os scriptados)`);
  console.log(`  bundle: ${out}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
