/**
 * Sync `data/cards.sqlite` into the edge Worker's D1 database (V1.4 I1, ADR-054).
 *
 * `pnpm cards:sync-d1 [--remote] [--name <d1-db-name>]`
 *
 * D1 is the "host's card database" for online decklist import (`apps/edge/src/
 * decklist.ts`) — Workers can't run `node:sqlite`, and `data/cards.sqlite`
 * (~60 MB) is far too big to ship in the Worker bundle. This script reads the
 * local sqlite (same source of truth as `pnpm cards:deck`), builds one row per
 * oracle card matching `apps/edge/schema.sql`, and writes a batched SQL file
 * that `wrangler d1 execute` applies. `--local` (default) targets the
 * Miniflare-backed local D1 used by `pnpm edge:dev`; `--remote` targets the
 * real Cloudflare resource — only useful once `wrangler d1 create` has been
 * run and `apps/edge/wrangler.toml`'s `database_id` is filled in.
 *
 * `card_tokens` carries each card's tokens already resolved (`cardTokens`:
 * script specs, Scryfall relations, curated art), so the edge resolver only
 * merges rows. Token printings themselves are not cards a decklist can name
 * and stay out of `cards`/`card_names`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenOracleId, type CardDefinition, type FaceScript } from '@mtg-runner/engine';
import { cardTokens } from '../packages/cards/src/cardTokens';
import { curatedTokenArt, loadEmblemParts, loadTokenParts, openDatabase, type Db } from '../packages/cards/src/db';
import { TOKEN_LAYOUTS } from '../packages/cards/src/import';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');
const OUT_PATH = resolve(ROOT, 'data/d1-sync.sql');
const EDGE_DIR = resolve(ROOT, 'apps/edge');
const SCHEMA_PATH = resolve(EDGE_DIR, 'schema.sql');
// D1 remote rejects a single SQL statement over 100_000 bytes (SQLITE_TOOBIG);
// `definition_json` varies a lot in size, so batch by bytes, not row count.
const MAX_STATEMENT_BYTES = 80_000;

const isToken = (column: string) => `${column} IN (${TOKEN_LAYOUTS.map((l) => `'${l}'`).join(', ')})`;

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const nameFlagIdx = args.indexOf('--name');
const dbName = nameFlagIdx >= 0 ? args[nameFlagIdx + 1]! : 'mtg-runner-cards';

interface Row {
  oracleId: string;
  name: string;
  faceName: string;
  definitionJson: string;
  art: string | null;
  artBack: string | null;
  hasScript: boolean;
}

function loadRows(db: Db): Row[] {
  const rows = db
    .prepare(
      `SELECT c.oracle_id, c.name AS card_name, c.definition_json, f.name AS face_name,
              p.image_url, p.image_url_back,
              (SELECT COUNT(*) FROM scripts s WHERE s.oracle_id = c.oracle_id AND s.face_index = 0) AS has_script
       FROM cards c
       JOIN faces f ON f.oracle_id = c.oracle_id AND f.face_index = 0
       LEFT JOIN printings p ON p.oracle_id = c.oracle_id
       WHERE NOT ${isToken('c.layout')}
       GROUP BY c.oracle_id`,
    )
    .all() as unknown as Record<string, unknown>[];
  return rows.map((r) => ({
    oracleId: String(r['oracle_id']),
    name: String(r['card_name']),
    faceName: String(r['face_name']),
    definitionJson: String(r['definition_json']),
    art: (r['image_url'] as string | null) ?? null,
    artBack: (r['image_url_back'] as string | null) ?? null,
    hasScript: Number(r['has_script'] ?? 0) > 0,
  }));
}

function loadTokenPrintingIds(db: Db): string[] {
  const rows = db.prepare(`SELECT oracle_id FROM cards WHERE ${isToken('layout')}`).all() as unknown as { oracle_id: string }[];
  return rows.map((r) => r.oracle_id);
}

function loadScripts(db: Db): Map<string, { faceIndex: number; script: FaceScript }[]> {
  const rows = db.prepare('SELECT oracle_id, face_index, script_json FROM scripts').all() as unknown as {
    oracle_id: string;
    face_index: number;
    script_json: string;
  }[];
  const byOracle = new Map<string, { faceIndex: number; script: FaceScript }[]>();
  for (const r of rows) {
    const list = byOracle.get(r.oracle_id) ?? [];
    list.push({ faceIndex: r.face_index, script: JSON.parse(r.script_json) as FaceScript });
    byOracle.set(r.oracle_id, list);
  }
  return byOracle;
}

function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

function sqlValue(s: string | null): string {
  return s === null ? 'NULL' : sqlString(s);
}

function chunkByBytes(items: string[], maxBytes: number): string[][] {
  const out: string[][] = [];
  let batch: string[] = [];
  let batchBytes = 0;
  for (const item of items) {
    const itemBytes = Buffer.byteLength(item, 'utf8') + 2; // ",\n" join overhead
    if (batch.length > 0 && batchBytes + itemBytes > maxBytes) {
      out.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(item);
    batchBytes += itemBytes;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}

function main(): void {
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);
  const db = openDatabase(DB_PATH);
  let sql = '';
  try {
    const scripts = loadScripts(db);
    const rows = loadRows(db);
    const parts = loadTokenParts(db);
    const emblemParts = loadEmblemParts(db);
    const curated = curatedTokenArt(db);

    const cardValues: string[] = [];
    const nameValues: string[] = [];
    const tokenValues: string[] = [];
    const emblemValues: string[] = [];
    const seenNames = new Set<string>();

    for (const r of rows) {
      const def = JSON.parse(r.definitionJson) as CardDefinition;
      for (const s of scripts.get(r.oracleId) ?? []) {
        const face = def.faces[s.faceIndex];
        if (face) face.script = s.script;
      }
      const face0 = def.faces[0];
      const isLand = face0?.types.includes('Land') ?? false;
      const scripted = r.hasScript && !face0?.script?.manualOnly;

      cardValues.push(
        `(${sqlString(r.oracleId)}, ${sqlString(r.name)}, ${sqlString(JSON.stringify(def))}, ` +
          `${sqlValue(r.art)}, ${sqlValue(r.artBack)}, ${isLand ? 1 : 0}, ${scripted ? 1 : 0})`,
      );

      for (const t of cardTokens(def, parts.get(r.oracleId) ?? [], curated)) {
        tokenValues.push(
          `(${sqlString(r.oracleId)}, ${sqlString(tokenOracleId(t.spec))}, ${sqlString(JSON.stringify(t.spec))}, ${sqlValue(t.art ?? null)})`,
        );
      }

      for (const e of emblemParts.get(r.oracleId) ?? []) {
        emblemValues.push(`(${sqlString(r.oracleId)}, ${sqlString(e.spec.artId!)}, ${sqlString(JSON.stringify(e.spec))}, ${sqlValue(e.art ?? null)})`);
      }

      for (const name of new Set([r.name, r.faceName])) {
        const key = name.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        nameValues.push(`(${sqlString(key)}, ${sqlString(r.oracleId)})`);
      }
    }

    for (const batch of chunkByBytes(cardValues, MAX_STATEMENT_BYTES)) {
      sql += `INSERT OR REPLACE INTO cards (oracle_id, name, definition_json, art, art_back, is_land, scripted) VALUES\n${batch.join(',\n')};\n`;
    }
    for (const batch of chunkByBytes(nameValues, MAX_STATEMENT_BYTES)) {
      sql += `INSERT OR REPLACE INTO card_names (name_lower, oracle_id) VALUES\n${batch.join(',\n')};\n`;
    }
    // Earlier syncs sent the curated token printings as cards a decklist could name.
    for (const batch of chunkByBytes(loadTokenPrintingIds(db).map(sqlString), MAX_STATEMENT_BYTES / 2)) {
      sql += `DELETE FROM card_names WHERE oracle_id IN (${batch.join(', ')});\n`;
      sql += `DELETE FROM cards WHERE oracle_id IN (${batch.join(', ')});\n`;
    }
    // A card's token list can shrink (a script changed), so it is rewritten whole.
    sql += 'DELETE FROM card_tokens;\n';
    for (const batch of chunkByBytes(tokenValues, MAX_STATEMENT_BYTES)) {
      sql += `INSERT OR REPLACE INTO card_tokens (oracle_id, token_id, spec_json, art) VALUES\n${batch.join(',\n')};\n`;
    }
    sql += 'DELETE FROM card_emblems;\n';
    for (const batch of chunkByBytes(emblemValues, MAX_STATEMENT_BYTES)) {
      sql += `INSERT OR REPLACE INTO card_emblems (oracle_id, emblem_id, spec_json, art) VALUES\n${batch.join(',\n')};\n`;
    }

    writeFileSync(OUT_PATH, sql);
    console.log(`${rows.length} cartas, ${nameValues.length} nomes, ${tokenValues.length} fichas, ${emblemValues.length} emblemas → ${OUT_PATH}`);
  } finally {
    db.close();
  }

  const target = remote ? '--remote' : '--local';
  console.log(`schema no D1 (${remote ? 'remote' : 'local'}: ${dbName})…`);
  execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', dbName, target, `--file=${SCHEMA_PATH}`], {
    cwd: EDGE_DIR,
    stdio: 'inherit',
    shell: true,
  });
  console.log(`aplicando dados no D1 (${remote ? 'remote' : 'local'}: ${dbName})…`);
  execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', dbName, target, `--file=${OUT_PATH}`], {
    cwd: EDGE_DIR,
    stdio: 'inherit',
    shell: true,
  });
  console.log('ok.');
}

main();
