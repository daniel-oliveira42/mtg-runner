/**
 * Online decklist import (V1.4 I1, ADR-054): resolves free-text decklists
 * against D1 instead of a git-committed bundle — "o cliente não precisa ter o
 * SQLite; quem valida nomes é quem tem a fonte da verdade" (ROADMAP.md). D1 is
 * populated by `pnpm cards:sync-d1` from `data/cards.sqlite` (`apps/edge/
 * schema.sql`); this module only reads it.
 */
import type { CardDefinition, DeckEntry, OracleId } from '@mtg-runner/engine';
import { parseDecklist } from '@mtg-runner/cards';
import type { DeckBundle } from './bundles';

export type DecklistResolution =
  | { ok: true; deck: DeckBundle }
  | { ok: false; error: 'missing'; missing: string[] }
  | { ok: false; error: 'empty' }
  | { ok: false; error: 'unconfigured' };

interface CardsRow {
  oracle_id: string;
  name: string;
  definition_json: string;
  art: string | null;
  art_back: string | null;
}

const LOOKUP_SQL =
  'SELECT c.oracle_id, c.name, c.definition_json, c.art, c.art_back ' +
  'FROM card_names n JOIN cards c ON c.oracle_id = n.oracle_id WHERE n.name_lower = ?';

/** D1 has no binding in a deployment that hasn't run the ADR-054 setup step yet. */
export function decklistImportConfigured(db: D1Database | undefined): db is D1Database {
  return !!db;
}

export async function resolveDecklist(db: D1Database | undefined, text: string): Promise<DecklistResolution> {
  if (!decklistImportConfigured(db)) return { ok: false, error: 'unconfigured' };
  const entries = parseDecklist(text);
  if (entries.length === 0) return { ok: false, error: 'empty' };

  const names = [...new Set(entries.map((e) => e.name.toLowerCase()))];
  const stmt = db.prepare(LOOKUP_SQL);
  const results = await db.batch<CardsRow>(names.map((n) => stmt.bind(n)));

  const byName = new Map<string, CardsRow>();
  results.forEach((res, i) => {
    const row = res.results[0];
    if (row) byName.set(names[i]!, row);
  });

  const missing = names.filter((n) => !byName.has(n));
  if (missing.length > 0) {
    const original = entries.filter((e) => missing.includes(e.name.toLowerCase())).map((e) => e.name);
    return { ok: false, error: 'missing', missing: [...new Set(original)] };
  }

  const cards: DeckEntry[] = [];
  const commanders: OracleId[] = [];
  const defs = new Map<OracleId, CardDefinition>();
  const art: Record<string, string> = {};
  const artBack: Record<string, string> = {};
  let commanderName: string | undefined;

  for (const e of entries) {
    const row = byName.get(e.name.toLowerCase())!;
    const oracleId = row.oracle_id as OracleId;
    if (!defs.has(oracleId)) defs.set(oracleId, JSON.parse(row.definition_json) as CardDefinition);
    if (row.art) art[oracleId] = row.art;
    if (row.art_back) artBack[oracleId] = row.art_back;
    if (e.commander) {
      commanders.push(oracleId);
      commanderName ??= row.name;
    } else {
      cards.push({ oracleId, count: e.count });
    }
  }

  const isLand = (d: CardDefinition) => d.faces[0]?.types.includes('Land') ?? false;
  const nonland = [...defs.values()].filter((d) => !isLand(d));
  const scripted = nonland.filter((d) => !!d.faces[0]?.script && !d.faces[0]?.script.manualOnly);
  const total = cards.reduce((n, c) => n + c.count, 0) + commanders.length;

  const deck: DeckBundle = {
    name: commanderName ?? 'Decklist colada',
    list: { cards, ...(commanders.length ? { commanders } : {}) },
    defs: [...defs.values()],
    art,
    ...(Object.keys(artBack).length ? { artBack } : {}),
    stats: { total, distinct: defs.size, scripted: scripted.length, unscripted: nonland.length - scripted.length },
  };
  return { ok: true, deck };
}
