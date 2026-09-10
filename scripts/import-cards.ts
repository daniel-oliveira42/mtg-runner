/**
 * Scryfall bulk → data/cards.sqlite.   `pnpm cards:import [oracle_cards|default_cards]`
 *
 * Scryfall now serves the bulk files as gzipped JSON Lines, so this is a plain
 * stream: https → gunzip → readline → JSON.parse per line. No 500 MB JSON.parse,
 * and no streaming-JSON dependency.
 *
 * Images are NOT downloaded here — `pnpm cards:images` caches only the printings
 * a deck actually uses. That is what removes the EDHPlay rate-limit problem: the
 * bulk file is one download, images are fetched once and kept.
 *
 * `db.ts` is imported by path on purpose: it pulls in `node:sqlite` and must
 * never reach the app bundle through the @mtg-runner/cards barrel.
 */
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { toRows, type ImportRow } from '../packages/cards/src/import';
import type { ScryfallCard } from '../packages/cards/src/scryfall';
import { countCards, insertBatch, openDatabase, type Db } from '../packages/cards/src/db';

const UA = 'mtg-runner/0.0.1 (local playtest tool; contact via github)';
const BATCH = 2000;

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');

interface BulkEntry {
  type: string;
  updated_at: string;
  compressed_size?: number;
  jsonl_download_uri?: string;
  download_uri?: string;
}

async function bulkEntry(type: string): Promise<BulkEntry> {
  const res = await fetch('https://api.scryfall.com/bulk-data', {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`bulk-data: HTTP ${res.status}`);
  const body = (await res.json()) as { data: BulkEntry[] };
  const entry = body.data.find((b) => b.type === type);
  if (!entry) throw new Error(`bulk type "${type}" not found; got: ${body.data.map((b) => b.type).join(', ')}`);
  return entry;
}

async function main(): Promise<void> {
  const type = process.argv[2] ?? 'oracle_cards';
  const entry = await bulkEntry(type);
  const url = entry.jsonl_download_uri ?? entry.download_uri;
  if (!url) throw new Error(`bulk entry "${type}" has no download uri`);
  if (!url.endsWith('.jsonl.gz')) throw new Error(`expected a .jsonl.gz bulk file, got ${url}`);

  const mb = Math.round((entry.compressed_size ?? 0) / 1048576);
  console.log(`${type} (atualizado ${entry.updated_at.slice(0, 10)}, ${mb} MB comprimido)`);
  console.log(`baixando ${url}`);

  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok || !res.body) throw new Error(`download: HTTP ${res.status}`);

  mkdirSync(dirname(DB_PATH), { recursive: true });
  const db: Db = openDatabase(DB_PATH);

  const lines = createInterface({
    input: Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]).pipe(createGunzip()),
    crlfDelay: Infinity,
  });

  let read = 0;
  let kept = 0;
  let skipped = 0;
  let batch: ImportRow[] = [];
  const started = Date.now();

  const flush = () => {
    if (!batch.length) return;
    insertBatch(db, batch);
    batch = [];
    const secs = ((Date.now() - started) / 1000).toFixed(0);
    process.stdout.write(`\r  ${read} lidas · ${kept} gravadas · ${skipped} ignoradas · ${secs}s`);
  };

  for await (const line of lines) {
    const trimmed = line.trim().replace(/,$/, '');
    // the JSONL body is one object per line, but tolerate a stray array wrapper
    if (!trimmed || trimmed === '[' || trimmed === ']') continue;
    read++;
    let card: ScryfallCard;
    try {
      card = JSON.parse(trimmed) as ScryfallCard;
    } catch {
      skipped++;
      continue;
    }
    const rows = toRows(card);
    if (!rows) {
      skipped++;
      continue;
    }
    batch.push(rows);
    kept++;
    if (batch.length >= BATCH) flush();
  }
  flush();
  process.stdout.write('\n');

  const total = countCards(db);
  db.close();
  console.log(`pronto: ${total} cartas em ${DB_PATH}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
