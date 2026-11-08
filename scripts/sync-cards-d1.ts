/**
 * Sync `data/cards.sqlite` into the edge Worker's D1 database (V1.4 I1, ADR-054).
 *
 * `pnpm cards:sync-d1 [--remote] [--full] [--name <d1-db-name>]`
 *
 * After the first sync to a database, only cards that changed since the last
 * one D1 accepted are sent (`scripts/d1Sync.ts`); `--full` sends everything.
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
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenOracleId, type CardDefinition, type FaceScript } from '@mtg-runner/engine';
import { cardTokens } from '../packages/cards/src/cardTokens';
import { curatedTokenArt, loadEmblemParts, loadTokenParts, openDatabase, type Db } from '../packages/cards/src/db';
import { TOKEN_LAYOUTS } from '../packages/cards/src/scryfall';
import { sqlString, sqlValue, syncPlan, type CardRecord, type SyncManifest } from './d1Sync';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');
const OUT_PATH = resolve(ROOT, 'data/d1-sync.sql');
/** What the last sync that D1 accepted sent, per target (d1Sync.ts). */
const MANIFEST_PATH = resolve(ROOT, 'data/d1-sync.manifest.json');
const EDGE_DIR = resolve(ROOT, 'apps/edge');
const SCHEMA_PATH = resolve(EDGE_DIR, 'schema.sql');
// D1 remote rejects a single SQL statement over 100_000 bytes (SQLITE_TOOBIG);
// `definition_json` varies a lot in size, so batch by bytes, not row count.
const MAX_STATEMENT_BYTES = 80_000;

const isToken = (column: string) => `${column} IN (${TOKEN_LAYOUTS.map((l) => `'${l}'`).join(', ')})`;

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const full = args.includes('--full');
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

/** The database the manifest belongs to: a new `database_id` starts over with a full sync. */
function syncTarget(): string {
  const toml = readFileSync(resolve(EDGE_DIR, 'wrangler.toml'), 'utf8');
  const id = /database_id\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? '';
  return `${remote ? 'remote' : 'local'}:${dbName}:${id}`;
}

function readManifests(): Record<string, SyncManifest> {
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Record<string, SyncManifest>;
  } catch {
    return {};
  }
}

function main(): void {
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);
  const db = openDatabase(DB_PATH);
  let plan: ReturnType<typeof syncPlan>;
  try {
    const scripts = loadScripts(db);
    const rows = loadRows(db);
    const parts = loadTokenParts(db);
    const emblemParts = loadEmblemParts(db);
    const curated = curatedTokenArt(db);

    const records: CardRecord[] = [];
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

      const record: CardRecord = {
        oracleId: r.oracleId,
        card:
          `(${sqlString(r.oracleId)}, ${sqlString(r.name)}, ${sqlString(JSON.stringify(def))}, ` +
          `${sqlValue(r.art)}, ${sqlValue(r.artBack)}, ${isLand ? 1 : 0}, ${scripted ? 1 : 0})`,
        names: [],
        tokens: cardTokens(def, parts.get(r.oracleId) ?? [], curated).map(
          (t) => `(${sqlString(r.oracleId)}, ${sqlString(tokenOracleId(t.spec))}, ${sqlString(JSON.stringify(t.spec))}, ${sqlValue(t.art ?? null)})`,
        ),
        emblems: (emblemParts.get(r.oracleId) ?? []).map(
          (e) => `(${sqlString(r.oracleId)}, ${sqlString(e.spec.artId!)}, ${sqlString(JSON.stringify(e.spec))}, ${sqlValue(e.art ?? null)})`,
        ),
      };
      for (const name of new Set([r.name, r.faceName])) {
        const key = name.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        record.names.push(`(${sqlString(key)}, ${sqlString(r.oracleId)})`);
      }
      records.push(record);
    }

    const key = syncTarget();
    plan = syncPlan(records, {
      previous: readManifests()[key] ?? null,
      target: key,
      tokenPrintingIds: loadTokenPrintingIds(db),
      maxStatementBytes: MAX_STATEMENT_BYTES,
      full,
    });
    writeFileSync(OUT_PATH, plan.sql);
    console.log(
      plan.full
        ? `sync completo: ${records.length} cartas → ${OUT_PATH}`
        : `sync parcial: ${plan.changed} cartas mudaram, ${plan.removed} saíram, de ${records.length} → ${OUT_PATH}`,
    );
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
  if (plan.sql) {
    console.log(`aplicando dados no D1 (${remote ? 'remote' : 'local'}: ${dbName})…`);
    execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', dbName, target, `--file=${OUT_PATH}`], {
      cwd: EDGE_DIR,
      stdio: 'inherit',
      shell: true,
    });
  } else {
    console.log('nenhuma carta mudou desde o último sync.');
  }
  // only now does D1 hold what the manifest says it does
  writeFileSync(MANIFEST_PATH, JSON.stringify({ ...readManifests(), [plan.manifest.target]: plan.manifest }) + '\n');
  console.log('ok.');
}

main();
