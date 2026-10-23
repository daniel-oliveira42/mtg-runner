/**
 * SQL for `pnpm cards:sync-d1`, kept pure so it can be tested without D1.
 *
 * A full sync rewrites every card, and the D1 Free plan allows 100k rows
 * written a day: a few of those can run out of it halfway. So a sync remembers
 * what it sent (a hash per card, in a manifest next to the local database,
 * written only after D1 took the file) and the next one sends only cards whose
 * row, names, tokens or emblems changed, plus deletes for cards that are gone.
 * Without a manifest, or one for another database, or with `--full`, it sends
 * everything as before.
 */
import { createHash } from 'node:crypto';

/** One oracle card as D1 stores it, each part already an SQL `(…)` tuple. */
export interface CardRecord {
  oracleId: string;
  card: string;
  names: string[];
  tokens: string[];
  emblems: string[];
}

export interface SyncManifest {
  version: 1;
  /** `database_id` and target the hashes were sent to; anything else is a full sync */
  target: string;
  hashes: Record<string, string>;
}

export interface SyncPlan {
  sql: string;
  manifest: SyncManifest;
  full: boolean;
  changed: number;
  removed: number;
}

export function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

export function sqlValue(s: string | null): string {
  return s === null ? 'NULL' : sqlString(s);
}

export function chunkByBytes(items: string[], maxBytes: number): string[][] {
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

export function recordHash(r: CardRecord): string {
  return createHash('sha256').update(JSON.stringify([r.card, r.names, r.tokens, r.emblems])).digest('hex');
}

export function syncPlan(
  records: CardRecord[],
  opts: { previous: SyncManifest | null; target: string; tokenPrintingIds: string[]; maxStatementBytes: number; full?: boolean },
): SyncPlan {
  const hashes = Object.fromEntries(records.map((r) => [r.oracleId, recordHash(r)]));
  const manifest: SyncManifest = { version: 1, target: opts.target, hashes };
  const previous = opts.previous?.version === 1 && opts.previous.target === opts.target && !opts.full ? opts.previous : null;
  const max = opts.maxStatementBytes;
  const inserts = (table: string, columns: string, values: string[]) =>
    chunkByBytes(values, max).map((batch) => `INSERT OR REPLACE INTO ${table} (${columns}) VALUES\n${batch.join(',\n')};\n`).join('');
  const deletes = (table: string, ids: string[]) =>
    chunkByBytes(ids.map(sqlString), max / 2).map((batch) => `DELETE FROM ${table} WHERE oracle_id IN (${batch.join(', ')});\n`).join('');

  const send = previous ? records.filter((r) => previous.hashes[r.oracleId] !== hashes[r.oracleId]) : records;
  const removed = previous ? Object.keys(previous.hashes).filter((id) => !(id in hashes)) : [];
  const all = (pick: (r: CardRecord) => string[]) => send.flatMap(pick);

  let sql = '';
  if (previous) {
    // a changed card's names, tokens and emblems are rewritten whole: any of them may have shrunk
    const touched = [...send.map((r) => r.oracleId), ...removed];
    sql += deletes('card_names', touched) + deletes('card_tokens', touched) + deletes('card_emblems', touched) + deletes('cards', removed);
  }
  sql += inserts('cards', 'oracle_id, name, definition_json, art, art_back, is_land, scripted', send.map((r) => r.card));
  sql += inserts('card_names', 'name_lower, oracle_id', all((r) => r.names));
  if (!previous) {
    // Earlier syncs sent the curated token printings as cards a decklist could name.
    sql += deletes('card_names', opts.tokenPrintingIds) + deletes('cards', opts.tokenPrintingIds);
    sql += 'DELETE FROM card_tokens;\n';
  }
  sql += inserts('card_tokens', 'oracle_id, token_id, spec_json, art', all((r) => r.tokens));
  if (!previous) sql += 'DELETE FROM card_emblems;\n';
  sql += inserts('card_emblems', 'oracle_id, emblem_id, spec_json, art', all((r) => r.emblems));
  return { sql, manifest, full: !previous, changed: send.length, removed: removed.length };
}
