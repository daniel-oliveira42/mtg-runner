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
import { tokenOracleId, type CardDefinition, type DeckEntry, type OracleId } from '@mtg-runner/engine';
import { parseDecklist, type ParsedLine } from '../packages/cards/src/decklist';
import { fetchPrintingArt, printKey, type PrintingArt, type PrintingHint } from '../packages/cards/src/printings';
import { emblemsOfDeck, getCardByName, getDefinition, openDatabase, tokensOfDeck, type Db } from '../packages/cards/src/db';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');
const BUNDLE_DIR = resolve(ROOT, 'apps/desktop/src/decks');
const LIST_DIR = resolve(ROOT, 'decks');

function decklistPaths(argv: string[]): string[] {
  if (argv.length) return argv.map((p) => resolve(ROOT, p));
  return readdirSync(LIST_DIR)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .map((f) => resolve(LIST_DIR, f));
}

const hintOf = (e: ParsedLine): PrintingHint => ({ name: e.name, set: e.print!.set, ...(e.print!.number ? { number: e.print!.number } : {}) });

/**
 * The printings a list names (ADR-055) — `data/cards.sqlite` holds one printing
 * per card, so a `decks/*.txt` line carrying "(SET) número" (a Moxfield export
 * pasted as-is) gets its art from Scryfall instead.
 */
async function printingArt(entries: ParsedLine[]): Promise<Map<string, PrintingArt>> {
  const hints = entries.filter((e) => e.print).map(hintOf);
  if (hints.length === 0) return new Map();
  const { byKey, failed } = await fetchPrintingArt(hints);
  if (failed) console.log(`  impressões que o Scryfall não resolveu: ${failed}`);
  return byKey;
}

async function exportDeck(db: Db, listPath: string): Promise<void> {
  const deckName = basename(listPath, extname(listPath));
  const entries = parseDecklist(readFileSync(listPath, 'utf8'));
  const printings = await printingArt(entries);

  const cards: DeckEntry[] = [];
  const commanders: OracleId[] = [];
  const defs = new Map<OracleId, CardDefinition>();
  const art: Record<OracleId, string> = {};
  const artBack: Record<OracleId, string> = {};
  const printArt: Record<string, string> = {};
  const printArtBack: Record<string, string> = {};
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

    // A wrong set or collector number must not swap the card: the database
    // resolved the name and stays authoritative.
    const hit = e.print ? printings.get(printKey(hintOf(e))) : undefined;
    const printed = hit?.oracleId === row.oracleId ? hit : undefined;
    if (printed?.art) {
      art[row.oracleId] = printed.art;
      printArt[printed.printId] = printed.art;
    }
    if (printed?.artBack) {
      artBack[row.oracleId] = printed.artBack;
      printArtBack[printed.printId] = printed.artBack;
    }

    const printId = printed?.printId ?? row.printId;
    if (e.commander) commanders.push(row.oracleId);
    else cards.push({ oracleId: row.oracleId, count: e.count, ...(printId ? { printId } : {}) });
  }

  if (missing.length) {
    console.error(`${deckName}: cartas não encontradas no banco:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }

  // Fichas: as que os scripts do deck criam e as que o Scryfall relaciona às
  // cartas (`all_parts`), com a arte curada (ADR-053) ou a da impressão.
  const { tokens, art: tokenArt } = tokensOfDeck(db, [...defs.values()]);
  const { emblems, art: emblemArt } = emblemsOfDeck(db, [...defs.values()]);
  for (const [id, src] of Object.entries(emblemArt)) art[id] ??= src;
  for (const [id, src] of Object.entries(tokenArt)) art[id] ??= src;
  const tokensMissingArt = tokens.filter((t) => !art[tokenOracleId(t)]).map((t) => t.name);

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
    ...(Object.keys(printArt).length ? { printArt } : {}),
    ...(Object.keys(printArtBack).length ? { printArtBack } : {}),
    ...(tokens.length ? { tokens } : {}),
    ...(emblems.length ? { emblems } : {}),
    stats: { total, distinct: defs.size, scripted: scripted.length, unscripted: nonland.length - scripted.length },
  };

  mkdirSync(BUNDLE_DIR, { recursive: true });
  const out = resolve(BUNDLE_DIR, `${deckName}.json`);
  writeFileSync(out, `${JSON.stringify(bundle, null, 2)}\n`);

  console.log(`${deckName}: ${total} cartas (${defs.size} distintas), comandante: ${commanders.length}`);
  console.log(`  não-terrenos scriptados: ${scripted.length}/${nonland.length}  (o bot só conjura os scriptados)`);
  console.log(`  fichas: ${tokens.length}${tokensMissingArt.length ? ` (sem arte: ${tokensMissingArt.join(', ')})` : ''}`);
  console.log(`  bundle: ${out}`);
}

async function main(): Promise<void> {
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);
  const paths = decklistPaths(process.argv.slice(2));
  if (!paths.length) throw new Error('nenhuma decklist em decks/*.txt');

  const db: Db = openDatabase(DB_PATH);
  try {
    for (const listPath of paths) await exportDeck(db, listPath);
  } finally {
    db.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
