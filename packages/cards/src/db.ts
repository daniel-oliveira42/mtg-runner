/**
 * The local card database (M2). Node-only: it uses `node:sqlite`, so it is
 * import tooling and tests, never the browser bundle. The client plays
 * exported deck bundles; it does not open this file.
 *
 * Deliberately NOT re-exported from index.ts: pulling `node:sqlite` into the app
 * bundle would break the browser dev loop. Import it by path from Node scripts.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { manaValue, parseManaCost, TOKEN_PALETTE, tokenArtId, tokenOracleId, type CardDefinition, type FaceScript, type OracleId } from '@mtg-runner/engine';
import { cardTokens, deckTokens, toTokenSpecAt, tokenFaceIndices, type CardToken } from './cardTokens';
import type { ImportRow } from './import';
import { TOKEN_LAYOUTS } from './scryfall';
import { deckEmblems, toEmblemSpec, type CardEmblem } from './cardEmblems';
import { TOKEN_ART } from './tokenArt';

export type Db = DatabaseSync;

/**
 * `node:sqlite` is a prefix-only builtin: it is absent from `module.builtinModules`,
 * so bundlers strip the prefix and hunt for a `sqlite` package that does not exist.
 * Loading it through createRequire keeps the specifier out of the module graph;
 * the `import type` above is erased at compile time, so the types stay honest.
 */
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;

const SCHEMA_PATH = fileURLToPath(new URL('../schema.sql', import.meta.url));

/** Opens (creating if needed) and applies schema.sql. `:memory:` works for tests. */
export function openDatabase(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync(SCHEMA_PATH, 'utf8'));
  return db;
}

/**
 * Writes one batch inside a single transaction. Scryfall's oracle bulk has one
 * row per oracle card, but re-running the import must be idempotent, so every
 * write is an upsert.
 */
export function insertBatch(db: Db, rows: ImportRow[]): void {
  const card = db.prepare(
    `INSERT INTO cards (oracle_id, name, layout, color_identity, commander_legal, definition_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(oracle_id) DO UPDATE SET
       name = excluded.name, layout = excluded.layout, color_identity = excluded.color_identity,
       commander_legal = excluded.commander_legal, definition_json = excluded.definition_json`,
  );
  const face = db.prepare(
    `INSERT INTO faces (oracle_id, face_index, name, mana_cost, mana_value, type_line, oracle_text, power, toughness)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const printing = db.prepare(
    `INSERT INTO printings (print_id, oracle_id, set_code, collector_number, image_url, image_url_back)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(print_id) DO UPDATE SET
       set_code = excluded.set_code, collector_number = excluded.collector_number,
       image_url = excluded.image_url, image_url_back = excluded.image_url_back`,
  );
  /*
   * Faces are replaced, not upserted: an UPDATE fires no trigger, so the FTS
   * index would keep the old text. DELETE fires `faces_ad`, which issues FTS5's
   * 'delete' command with the old values — the only correct way to shrink an
   * external-content index. Never DELETE FROM faces_fts directly: that corrupts it.
   */
  const dropFaces = db.prepare('DELETE FROM faces WHERE oracle_id = ?');
  const dropParts = db.prepare('DELETE FROM token_parts WHERE oracle_id = ?');
  const part = db.prepare('INSERT OR IGNORE INTO token_parts (oracle_id, token_print_id, token_name) VALUES (?, ?, ?)');

  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const c = r.cards;
      card.run(c.oracle_id, c.name, c.layout, c.color_identity, c.commander_legal, c.definition_json);
      dropFaces.run(c.oracle_id);
      for (const f of r.faces) {
        face.run(
          f.oracle_id,
          f.face_index,
          f.name,
          f.mana_cost,
          manaValue(parseManaCost(f.mana_cost ?? undefined)),
          f.type_line,
          f.oracle_text,
          f.power,
          f.toughness,
        );
      }
      const p = r.printing;
      printing.run(p.print_id, p.oracle_id, p.set_code, p.collector_number, p.image_url, p.image_url_back);
      dropParts.run(c.oracle_id);
      for (const t of r.tokenParts) part.run(t.oracle_id, t.token_print_id, t.token_name);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export interface CardRow {
  oracleId: OracleId;
  name: string;
  colorIdentity: string;
  commanderLegal: boolean;
  typeLine: string;
  manaCost: string | null;
  manaValue: number;
  oracleText: string;
  printId: string | null;
  imageUrl: string | null;
  /** the back face's image, for a double-faced card (ADR-032) */
  imageUrlBack: string | null;
  /** true when a script exists for face 0 — i.e. a bot can play it */
  scripted: boolean;
}

const CARD_SELECT = `
  SELECT c.oracle_id, c.name, c.color_identity, c.commander_legal,
         f.type_line, f.mana_cost, f.mana_value, f.oracle_text,
         p.print_id, p.image_url, p.image_url_back,
         (SELECT COUNT(*) FROM scripts s WHERE s.oracle_id = c.oracle_id AND s.face_index = 0) AS has_script
  FROM cards c
  JOIN faces f ON f.oracle_id = c.oracle_id AND f.face_index = 0
  LEFT JOIN printings p ON p.oracle_id = c.oracle_id`;

/** Token printings share the tables with real cards; a name lookup or a search never means them. */
const NOT_TOKEN = `c.layout NOT IN (${TOKEN_LAYOUTS.map((l) => `'${l}'`).join(', ')})`;

function toCardRow(r: Record<string, unknown>): CardRow {
  return {
    oracleId: String(r['oracle_id']),
    name: String(r['name']),
    colorIdentity: String(r['color_identity'] ?? ''),
    commanderLegal: Number(r['commander_legal']) === 1,
    typeLine: String(r['type_line'] ?? ''),
    manaCost: (r['mana_cost'] as string | null) ?? null,
    manaValue: Number(r['mana_value'] ?? 0),
    oracleText: String(r['oracle_text'] ?? ''),
    printId: (r['print_id'] as string | null) ?? null,
    imageUrl: (r['image_url'] as string | null) ?? null,
    imageUrlBack: (r['image_url_back'] as string | null) ?? null,
    scripted: Number(r['has_script'] ?? 0) > 0,
  };
}

/** Full-text search over name, type line and oracle text. Node tooling only. */
export function searchCards(db: Db, query: string, limit = 50): CardRow[] {
  const q = query.trim();
  if (!q) return [];
  const rows = db
    .prepare(
      `${CARD_SELECT}
       JOIN faces_fts ON faces_fts.rowid = f.rowid
       WHERE faces_fts MATCH ? AND ${NOT_TOKEN}
       GROUP BY c.oracle_id
       ORDER BY rank
       LIMIT ?`,
    )
    .all(ftsQuery(q), limit) as unknown as Record<string, unknown>[];
  return rows.map(toCardRow);
}

/** FTS5 syntax is user-hostile; quote every term and prefix-match the last one. */
export function ftsQuery(input: string): string {
  const terms = input
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/"/g, ''));
  if (terms.length === 0) return '""';
  return terms.map((t, i) => (i === terms.length - 1 ? `"${t}"*` : `"${t}"`)).join(' ');
}

export function getCardByName(db: Db, name: string): CardRow | null {
  // Face name too: EDHREC lists write "Malakir Rebirth", Scryfall stores
  // "Malakir Rebirth // Malakir Mire" on the card and the front on face 0.
  const row = db
    .prepare(
      `${CARD_SELECT} WHERE (c.name = ? COLLATE NOCASE OR f.name = ? COLLATE NOCASE) AND ${NOT_TOKEN} GROUP BY c.oracle_id LIMIT 1`,
    )
    .get(name, name) as Record<string, unknown> | undefined;
  return row ? toCardRow(row) : null;
}

/**
 * The engine's CardDefinition, with the script from the `scripts` table attached
 * per face. A card with no script row stays "papelão" — that is the design
 * (ADR-004), not a failure.
 */
export function getDefinition(db: Db, oracleId: OracleId): CardDefinition | null {
  const row = db.prepare('SELECT definition_json FROM cards WHERE oracle_id = ?').get(oracleId) as
    | { definition_json: string }
    | undefined;
  if (!row) return null;
  const def = JSON.parse(row.definition_json) as CardDefinition;
  const scripts = db.prepare('SELECT face_index, script_json FROM scripts WHERE oracle_id = ?').all(oracleId) as unknown as {
    face_index: number;
    script_json: string;
  }[];
  for (const s of scripts) {
    const face = def.faces[s.face_index];
    if (face) face.script = JSON.parse(s.script_json) as FaceScript;
  }
  return def;
}

export function putScript(db: Db, oracleId: OracleId, faceIndex: number, script: FaceScript, source = 'manual', verified = false): void {
  db.prepare(
    `INSERT INTO scripts (oracle_id, face_index, script_json, source, verified) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(oracle_id, face_index) DO UPDATE SET
       script_json = excluded.script_json, source = excluded.source, verified = excluded.verified`,
  ).run(oracleId, faceIndex, JSON.stringify(script), source, verified ? 1 : 0);
}

export function countCards(db: Db): number {
  const r = db.prepare('SELECT COUNT(*) AS n FROM cards').get() as { n: number };
  return Number(r.n);
}

export interface PrintingRow {
  printId: string;
  oracleId: OracleId;
  name: string;
  layout: string;
  imageUrl: string | null;
  imageUrlBack: string | null;
}

/** One specific printing by Scryfall id — used to resolve a curated `TOKEN_ART` entry to its image. */
export function getPrinting(db: Db, printId: string): PrintingRow | null {
  const row = db
    .prepare(
      `SELECT p.print_id, p.oracle_id, c.name, c.layout, p.image_url, p.image_url_back
       FROM printings p JOIN cards c ON c.oracle_id = p.oracle_id
       WHERE p.print_id = ?`,
    )
    .get(printId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    printId: String(row['print_id']),
    oracleId: String(row['oracle_id']),
    name: String(row['name']),
    layout: String(row['layout']),
    imageUrl: (row['image_url'] as string | null) ?? null,
    imageUrlBack: (row['image_url_back'] as string | null) ?? null,
  };
}

/**
 * Every card's Scryfall token relations, as specs with their printing's art.
 * A relation whose printing `pnpm cards:tokens` has not fetched (or that is
 * no token the engine can model, like "Copy") is left out.
 */
function relatedPrintings(db: Db) {
  const rows = db
    .prepare(
      `SELECT tp.oracle_id, tp.token_name, c.definition_json, p.image_url, p.image_url_back
       FROM token_parts tp
       JOIN printings p ON p.print_id = tp.token_print_id
       JOIN cards c ON c.oracle_id = p.oracle_id
       ORDER BY tp.rowid`,
    )
    .all() as unknown as { oracle_id: string; token_name: string; definition_json: string; image_url: string | null; image_url_back: string | null }[];
  return rows;
}

export function loadTokenParts(db: Db): Map<OracleId, CardToken[]> {
  const byCard = new Map<OracleId, CardToken[]>();
  const rows = relatedPrintings(db);
  for (const r of rows) {
    const def = JSON.parse(r.definition_json) as CardDefinition;
    for (const face of tokenFaceIndices(def, r.token_name)) {
      const spec = toTokenSpecAt(def, face);
      if (!spec) continue;
      const art = (face === 1 ? r.image_url_back : r.image_url) ?? undefined;
      const list = byCard.get(r.oracle_id) ?? [];
      list.push({ spec, ...(art ? { art } : {}) });
      byCard.set(r.oracle_id, list);
    }
  }
  return byCard;
}

export function loadEmblemParts(db: Db): Map<OracleId, CardEmblem[]> {
  const byCard = new Map<OracleId, CardEmblem[]>();
  for (const r of relatedPrintings(db)) {
    const def = JSON.parse(r.definition_json) as CardDefinition;
    const spec = toEmblemSpec(def, r.token_name);
    if (!spec) continue;
    const index = Number(spec.artId!.split(':').at(-1));
    const art = (index === 1 ? r.image_url_back : r.image_url) ?? undefined;
    const list = byCard.get(r.oracle_id) ?? [];
    list.push({ spec, ...(art ? { art } : {}) });
    byCard.set(r.oracle_id, list);
  }
  return byCard;
}

export function emblemsOfDeck(db: Db, defs: readonly CardDefinition[]): ReturnType<typeof deckEmblems> {
  const parts = loadEmblemParts(db);
  return deckEmblems(defs.map((d) => parts.get(d.oracleId) ?? []));
}

/** The hand-picked art of a token art key (`TOKEN_ART`), when its printing is in the database. */
export function curatedTokenArt(db: Db): (artId: OracleId) => string | undefined {
  const cache = new Map<OracleId, string | undefined>();
  return (artId) => {
    if (!cache.has(artId)) {
      const entry = TOKEN_ART[artId];
      cache.set(artId, (entry && getPrinting(db, entry.printId)?.imageUrl) ?? undefined);
    }
    return cache.get(artId);
  };
}

/** The bundle's `tokens` and their art for a deck's definitions (`pnpm cards:deck`). */
export function tokensOfDeck(db: Db, defs: readonly CardDefinition[]): ReturnType<typeof deckTokens> {
  const parts = loadTokenParts(db);
  const curated = curatedTokenArt(db);
  return deckTokens(defs.map((d) => cardTokens(d, parts.get(d.oracleId) ?? [], curated)));
}

/**
 * Every token a card in the database makes, plus the engine's palette: the
 * token window's search catalog (`pnpm cards:token-catalog`). It goes through
 * the same `cardTokens`, so a token found by search is the one a deck offers
 * (a Treasure with its mana ability, the curated art). Sorted by name.
 */
export function allTokens(db: Db): CardToken[] {
  const parts = loadTokenParts(db);
  const curated = curatedTokenArt(db);
  const scripted = (db.prepare('SELECT DISTINCT oracle_id FROM scripts').all() as { oracle_id: string }[]).map((r) => r.oracle_id);
  const palette = TOKEN_PALETTE.map((spec): CardToken => {
    const art = curated(tokenArtId(spec));
    return { spec, ...(art ? { art } : {}) };
  });
  const perCard: CardToken[][] = [palette];
  for (const id of new Set([...parts.keys(), ...scripted])) {
    const def = getDefinition(db, id);
    if (def) perCard.push(cardTokens(def, parts.get(id) ?? [], curated));
  }
  const byId = new Map<OracleId, CardToken>();
  for (const t of perCard.flat()) {
    const id = tokenOracleId(t.spec);
    const prev = byId.get(id);
    if (!prev) byId.set(id, t);
    else if (!prev.art && t.art) byId.set(id, { ...prev, art: t.art });
  }
  return [...byId.values()].sort((a, b) => a.spec.name.localeCompare(b.spec.name) || tokenOracleId(a.spec).localeCompare(tokenOracleId(b.spec)));
}
