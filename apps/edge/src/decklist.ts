/**
 * Online decklist import (V1.4 I1, ADR-054): resolves free-text decklists
 * against D1 instead of a git-committed bundle — "o cliente não precisa ter o
 * SQLite; quem valida nomes é quem tem a fonte da verdade" (ROADMAP.md). D1 is
 * populated by `pnpm cards:sync-d1` from `data/cards.sqlite` (`apps/edge/
 * schema.sql`); this module only reads it.
 */
import type { CardDefinition, DeckEntry, EmblemSpec, OracleId, TokenSpec } from '@mtg-runner/engine';
import {
  deckTokens,
  deckEmblems,
  fetchPrintingArt,
  parseDecklist,
  printKey,
  type CardToken,
  type CardEmblem,
  type ParsedLine,
  type PrintingArt,
  type PrintingHint,
} from '@mtg-runner/cards';
import type { DeckBundle } from './bundles';

export type DecklistResolution =
  | { ok: true; deck: DeckBundle }
  | { ok: false; error: 'missing'; missing: string[] }
  | { ok: false; error: 'empty' }
  | { ok: false; error: 'too-large' }
  | { ok: false; error: 'unconfigured' };

/**
 * A Commander list is 100 cards. Past these a paste is not a deck (a whole
 * collection, a slipped count), and all of it would go to D1, into the room's
 * `meta` — one stored value, 2 MiB at most — and into the deal.
 */
export const DECKLIST_MAX_CHARS = 20_000;
export const DECKLIST_MAX_CARDS = 120;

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

interface TokenRow {
  spec_json: string;
  art: string | null;
}

const TOKENS_SQL = 'SELECT spec_json, art FROM card_tokens WHERE oracle_id = ? ORDER BY rowid';

/**
 * Each card's tokens, as `pnpm cards:sync-d1` resolved them. Never throws: a
 * D1 synced before `card_tokens` existed resolves the deck without tokens.
 */
async function tokensOf(db: D1Database, oracleIds: OracleId[]): Promise<CardToken[][]> {
  try {
    const stmt = db.prepare(TOKENS_SQL);
    const results = await db.batch<TokenRow>(oracleIds.map((id) => stmt.bind(id)));
    return results.map((res) =>
      res.results.map((r) => ({ spec: JSON.parse(r.spec_json) as TokenSpec, ...(r.art ? { art: r.art } : {}) })),
    );
  } catch {
    return [];
  }
}

async function emblemsOf(db: D1Database, oracleIds: OracleId[]): Promise<CardEmblem[][]> {
  try {
    const stmt = db.prepare('SELECT spec_json, art FROM card_emblems WHERE oracle_id = ? ORDER BY rowid');
    const results = await db.batch<TokenRow>(oracleIds.map((id) => stmt.bind(id)));
    return results.map((res) => res.results.map((r) => ({ spec: JSON.parse(r.spec_json) as EmblemSpec, ...(r.art ? { art: r.art } : {}) })));
  } catch {
    // Existing deployments can resolve decks before the emblem data migration.
    return [];
  }
}

export interface ResolveDecklistOptions {
  fetchImpl?: typeof fetch;
  maxLookups?: number;
  /** how long the Scryfall round-trip may hold up a claim */
  timeoutMs?: number;
}

const PRINTING_TIMEOUT_MS = 2_500;

const hintOf = (e: ParsedLine): PrintingHint => ({ name: e.name, set: e.print!.set, ...(e.print!.number ? { number: e.print!.number } : {}) });

/**
 * Art for the printings the list names (ADR-055). Never throws and never runs
 * without annotations: a pasted decklist resolves against D1 whether or not
 * Scryfall answers — the printing is a nicety, the card is the deck.
 */
async function printingArt(entries: ParsedLine[], opts: ResolveDecklistOptions): Promise<Map<string, PrintingArt>> {
  const hints = entries.filter((e) => e.print).map(hintOf);
  if (hints.length === 0) return new Map();
  try {
    const { byKey } = await fetchPrintingArt(hints, {
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
      ...(opts.maxLookups !== undefined ? { maxLookups: opts.maxLookups } : {}),
      signal: AbortSignal.timeout(opts.timeoutMs ?? PRINTING_TIMEOUT_MS),
    });
    return byKey;
  } catch {
    return new Map();
  }
}

/** D1 has no binding in a deployment that hasn't run the ADR-054 setup step yet. */
export function decklistImportConfigured(db: D1Database | undefined): db is D1Database {
  return !!db;
}

export async function resolveDecklist(
  db: D1Database | undefined,
  text: string,
  opts: ResolveDecklistOptions = {},
): Promise<DecklistResolution> {
  if (!decklistImportConfigured(db)) return { ok: false, error: 'unconfigured' };
  if (text.length > DECKLIST_MAX_CHARS) return { ok: false, error: 'too-large' };
  const entries = parseDecklist(text);
  if (entries.length === 0) return { ok: false, error: 'empty' };
  if (entries.reduce((n, e) => n + e.count, 0) > DECKLIST_MAX_CARDS) return { ok: false, error: 'too-large' };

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

  const printings = await printingArt(entries, opts);

  const cards: DeckEntry[] = [];
  const commanders: OracleId[] = [];
  const defs = new Map<OracleId, CardDefinition>();
  const art: Record<string, string> = {};
  const artBack: Record<string, string> = {};
  const printArt: Record<string, string> = {};
  const printArtBack: Record<string, string> = {};
  let commanderName: string | undefined;

  for (const e of entries) {
    const row = byName.get(e.name.toLowerCase())!;
    const oracleId = row.oracle_id as OracleId;
    if (!defs.has(oracleId)) defs.set(oracleId, JSON.parse(row.definition_json) as CardDefinition);
    if (row.art) art[oracleId] = row.art;
    if (row.art_back) artBack[oracleId] = row.art_back;

    // A wrong set or collector number must not swap the card: D1 resolved the
    // name and stays authoritative, the printing only dresses it.
    const hit = e.print ? printings.get(printKey(hintOf(e))) : undefined;
    const printed = hit?.oracleId === oracleId ? hit : undefined;
    if (printed?.art) {
      art[oracleId] = printed.art;
      printArt[printed.printId] = printed.art;
    }
    if (printed?.artBack) {
      artBack[oracleId] = printed.artBack;
      printArtBack[printed.printId] = printed.artBack;
    }

    if (e.commander) {
      // `DeckList.commanders` is oracle ids only, so a commander wears its
      // chosen printing through the oracle-keyed map.
      commanders.push(oracleId);
      commanderName ??= row.name;
    } else {
      cards.push({ oracleId, count: e.count, ...(printed ? { printId: printed.printId } : {}) });
    }
  }

  const { tokens, art: tokenArt } = deckTokens(await tokensOf(db, [...defs.keys()]));
  const { emblems, art: emblemArt } = deckEmblems(await emblemsOf(db, [...defs.keys()]));
  for (const [id, src] of Object.entries(emblemArt)) art[id] ??= src;
  for (const [id, src] of Object.entries(tokenArt)) art[id] ??= src;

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
    ...(Object.keys(printArt).length ? { printArt } : {}),
    ...(Object.keys(printArtBack).length ? { printArtBack } : {}),
    ...(tokens.length ? { tokens } : {}),
    ...(emblems.length ? { emblems } : {}),
    stats: { total, distinct: defs.size, scripted: scripted.length, unscripted: nonland.length - scripted.length },
  };
  return { ok: true, deck };
}

/** Most decklists a player can resolve outside a room per window — a Goldfish launch is one. */
export const DECK_RESOLVE_LIMIT = 30;
export const DECK_RESOLVE_WINDOW_MS = 15 * 60 * 1000;

/**
 * `POST /decks/resolve` (the deck workshop's solo path): the same resolution a
 * pasted decklist gets in `/claim`, answered as HTTP. The client plays the
 * bundle locally, so nothing is stored here.
 */
export function resolveResponse(resolution: DecklistResolution): { status: number; body: unknown } {
  if (resolution.ok) return { status: 200, body: { deck: resolution.deck } };
  if (resolution.error === 'unconfigured') return { status: 501, body: { error: 'unconfigured' } };
  return { status: 422, body: resolution };
}
