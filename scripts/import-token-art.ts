/**
 * Fetch of the Scryfall token printings the database points at: every token
 * a card relates to (`all_parts`, stored by `pnpm cards:import` in
 * `token_parts`) plus the ones curated in `packages/cards/src/tokenArt.ts`.
 * `pnpm cards:tokens`   (ADR-053)
 *
 * The main bulk import (`pnpm cards:import`) never contains tokens: Scryfall's
 * `oracle_cards` bulk excludes them entirely, and switching to `default_cards`
 * to get them would balloon the import from ~30s/24 MB to every printing of
 * every card. Instead this hits Scryfall's `/cards/collection` endpoint (up to
 * 75 ids per request) for just those print ids, and writes them into the same `cards`/`faces`/`printings` tables
 * the bulk import uses — so `art` lookups don't care where a row came from.
 *
 * Run after `pnpm cards:import` and before `pnpm cards:script`.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toTokenRow, type ImportRow } from '../packages/cards/src/import';
import type { ScryfallCard } from '../packages/cards/src/scryfall';
import { TOKEN_ART } from '../packages/cards/src/tokenArt';
import { countCards, insertBatch, openDatabase, type Db } from '../packages/cards/src/db';

const UA = 'mtg-runner/0.0.1 (local playtest tool; contact via github)';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function fetchCollection(ids: string[]): Promise<{ cards: ScryfallCard[]; notFound: string[] }> {
  const res = await fetch('https://api.scryfall.com/cards/collection', {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ identifiers: ids.map((id) => ({ id })) }),
  });
  if (!res.ok) throw new Error(`cards/collection: HTTP ${res.status}`);
  const body = (await res.json()) as { data: ScryfallCard[]; not_found?: { id: string }[] };
  return { cards: body.data, notFound: body.not_found?.map((n) => n.id) ?? [] };
}

/** Scryfall asks for 50–100 ms between requests. */
const pause = () => new Promise((r) => setTimeout(r, 100));

async function main(): Promise<void> {
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);
  const db: Db = openDatabase(DB_PATH);
  const curated = Object.values(TOKEN_ART).map((e) => e.printId);
  const related = (db.prepare('SELECT DISTINCT token_print_id FROM token_parts').all() as { token_print_id: string }[]).map(
    (r) => r.token_print_id,
  );
  const printIds = [...new Set([...curated, ...related])];
  console.log(`${related.length} impressões de fichas/emblemas relacionadas a cartas, ${curated.length} curadas`);

  let kept = 0;
  const notFound: string[] = [];
  const batches = chunks(printIds, 75);
  for (const [i, batch] of batches.entries()) {
    if (i > 0) await pause();
    const { cards, notFound: missing } = await fetchCollection(batch);
    notFound.push(...missing);
    const rows = cards.map(toTokenRow).filter((r): r is ImportRow => r !== null);
    if (rows.length) insertBatch(db, rows);
    kept += rows.length;
    process.stdout.write(`\r  ${i + 1}/${batches.length} lotes · ${kept} gravadas`);
  }
  process.stdout.write('\n');

  const total = countCards(db);
  db.close();
  console.log(`fichas: ${kept}/${printIds.length} print_ids gravados (o resto não é ficha que a engine modele)`);
  if (notFound.length) console.log(`  não encontrados no Scryfall: ${notFound.length}`);
  const missingCurated = curated.filter((id) => notFound.includes(id));
  if (missingCurated.length) console.error(`  curadas não encontradas: ${missingCurated.join(', ')}`);
  console.log(`total na tabela cards: ${total}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
