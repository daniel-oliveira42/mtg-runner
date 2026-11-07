/**
 * Token catalog for the token window's search.   `pnpm cards:token-catalog`
 *
 * Reads data/cards.sqlite and writes apps/desktop/src/tokens/catalog.json:
 * every token a card in the database makes (`allTokens`: script specs,
 * Scryfall relations, curated art) plus the engine's palette. The client
 * loads it on demand, so a token the deck import missed is still one search
 * away, offline too. Run after `pnpm cards:tokens` and `pnpm cards:script`.
 *
 * Kept out of `src/decks/` on purpose: that folder is the bundle glob and a
 * change there redeploys the edge.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTokens, openDatabase } from '../packages/cards/src/db';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');
const OUT = resolve(ROOT, 'apps/desktop/src/tokens/catalog.json');

if (!existsSync(DB_PATH)) {
  console.error(`${DB_PATH} não existe — rode pnpm cards:import e pnpm cards:tokens antes`);
  process.exit(1);
}

const db = openDatabase(DB_PATH);
const tokens = allTokens(db);
db.close();

mkdirSync(dirname(OUT), { recursive: true });
// one token per line: diffs stay readable when a re-import adds a few
const body = tokens.map((t) => JSON.stringify(t.art ? { spec: t.spec, art: t.art } : { spec: t.spec })).join(',\n');
writeFileSync(OUT, `{"tokens":[\n${body}\n]}\n`);

const withoutArt = tokens.filter((t) => !t.art).length;
console.log(`catálogo de fichas: ${tokens.length} fichas (${withoutArt} sem arte)`);
console.log(`  ${OUT}`);
