/**
 * `POST /decks/import`: a deck builder's link → decklist text, so a player can
 * paste a link instead of exporting. The sites' APIs answer no CORS to our
 * origin, so the edge fetches them. The result is plain `// commander` /
 * `// deck` text with `(SET) number`: the client treats it as if it were
 * pasted, and the D1 resolver stays the only judge of card names.
 *
 * Archidekt and Moxfield have public JSON APIs. MTGGoldfish and TappedOut sit
 * behind a bot challenge, so they — and any other builder — get `unsupported`
 * and the player exports text instead.
 */

export type DeckSite = 'archidekt' | 'moxfield';

export type DeckLink =
  | { ok: true; site: DeckSite; id: string }
  | { ok: false; error: 'not-a-link' | 'unsupported' };

export type DeckImport =
  | { ok: true; name: string; decklistText: string }
  | { ok: false; error: 'not-a-link' | 'unsupported' | 'not-found' | 'unreachable' | 'empty' };

const ARCHIDEKT_HOSTS = new Set(['archidekt.com', 'www.archidekt.com']);
const MOXFIELD_HOSTS = new Set(['moxfield.com', 'www.moxfield.com']);

export function parseDeckLink(raw: string): DeckLink {
  const text = raw.trim();
  if (!/^https?:\/\/\S+$/i.test(text) && !/^(www\.)?[a-z0-9-]+\.[a-z]{2,}\/\S*$/i.test(text)) {
    return { ok: false, error: 'not-a-link' };
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, error: 'not-a-link' };
  }
  const host = url.hostname.toLowerCase();
  if (ARCHIDEKT_HOSTS.has(host)) {
    const m = /^\/decks\/(\d{1,12})(?:\/|$)/.exec(url.pathname);
    return m ? { ok: true, site: 'archidekt', id: m[1]! } : { ok: false, error: 'unsupported' };
  }
  if (MOXFIELD_HOSTS.has(host)) {
    const m = /^\/decks\/([A-Za-z0-9_-]{1,64})(?:\/|$)/.exec(url.pathname);
    return m ? { ok: true, site: 'moxfield', id: m[1]! } : { ok: false, error: 'unsupported' };
  }
  return { ok: false, error: 'unsupported' };
}

interface Line {
  count: number;
  name: string;
  set?: string;
  number?: string;
}

const lineText = (l: Line): string =>
  `${l.count} ${l.name}${l.set ? ` (${l.set.toUpperCase()})${l.number ? ` ${l.number}` : ''}` : ''}`;

function toText(commanders: Line[], cards: Line[]): string {
  const out: string[] = [];
  if (commanders.length) out.push('// commander', ...commanders.map((c) => lineText({ ...c, count: 1 })));
  out.push('// deck', ...cards.map(lineText));
  return out.join('\n') + '\n';
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const qty = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);

// ---------------------------------------------------------------- Archidekt

interface ArchidektDeck {
  name?: unknown;
  categories?: { name?: unknown; includedInDeck?: unknown; isPremier?: unknown }[];
  cards?: {
    quantity?: unknown;
    categories?: unknown;
    deletedAt?: unknown;
    card?: { collectorNumber?: unknown; edition?: { editioncode?: unknown }; oracleCard?: { name?: unknown } };
  }[];
}

/**
 * A card counts when one of its categories goes in the deck (Sideboard and
 * Maybeboard don't). The commander is the premier category — "Commander" by
 * default, whatever the owner renamed it to.
 */
export function archidektToDecklist(deck: ArchidektDeck): { name: string; decklistText: string } | null {
  const excluded = new Set<string>();
  const premier = new Set<string>(['commander']);
  for (const c of deck.categories ?? []) {
    const name = str(c?.name)?.toLowerCase();
    if (!name) continue;
    if (c.includedInDeck === false) excluded.add(name);
    if (c.isPremier === true) premier.add(name);
  }
  const commanders: Line[] = [];
  const cards: Line[] = [];
  for (const entry of deck.cards ?? []) {
    if (entry?.deletedAt) continue;
    const name = str(entry.card?.oracleCard?.name);
    const count = qty(entry.quantity);
    if (!name || !count) continue;
    const categories = (Array.isArray(entry.categories) ? entry.categories : [])
      .map((c) => str(c)?.toLowerCase())
      .filter((c): c is string => !!c);
    if (categories.length && categories.every((c) => excluded.has(c))) continue;
    const line: Line = {
      count,
      name,
      ...(str(entry.card?.edition?.editioncode) ? { set: str(entry.card?.edition?.editioncode)! } : {}),
      ...(str(entry.card?.collectorNumber) ? { number: str(entry.card?.collectorNumber)! } : {}),
    };
    (categories.some((c) => premier.has(c)) ? commanders : cards).push(line);
  }
  if (commanders.length + cards.length === 0) return null;
  return { name: str(deck.name) ?? commanders[0]?.name ?? 'Archidekt', decklistText: toText(commanders, cards) };
}

// ---------------------------------------------------------------- Moxfield

interface MoxfieldCard {
  quantity?: unknown;
  card?: { name?: unknown; set?: unknown; cn?: unknown };
}
interface MoxfieldBoard {
  cards?: Record<string, MoxfieldCard>;
}
interface MoxfieldDeck {
  name?: unknown;
  boards?: { commanders?: MoxfieldBoard; mainboard?: MoxfieldBoard };
}

/** Commanders and mainboard only: sideboard, maybeboard and companions stay outside the 100. */
export function moxfieldToDecklist(deck: MoxfieldDeck): { name: string; decklistText: string } | null {
  const read = (board: MoxfieldBoard | undefined): Line[] =>
    Object.values(board?.cards ?? {}).flatMap((e) => {
      const name = str(e?.card?.name);
      const count = qty(e?.quantity);
      if (!name || !count) return [];
      return [{
        count,
        name,
        ...(str(e.card?.set) ? { set: str(e.card?.set)! } : {}),
        ...(str(e.card?.cn) ? { number: str(e.card?.cn)! } : {}),
      }];
    });
  const commanders = read(deck.boards?.commanders);
  const cards = read(deck.boards?.mainboard);
  if (commanders.length + cards.length === 0) return null;
  return { name: str(deck.name) ?? commanders[0]?.name ?? 'Moxfield', decklistText: toText(commanders, cards) };
}

// ---------------------------------------------------------------- fetch

const API: Record<DeckSite, (id: string) => string> = {
  archidekt: (id) => `https://archidekt.com/api/decks/${id}/`,
  moxfield: (id) => `https://api2.moxfield.com/v3/decks/all/${encodeURIComponent(id)}`,
};

/** A Commander deck's JSON is a few hundred KB; past this it is not a deck. */
const MAX_BYTES = 5 * 1024 * 1024;

export async function importDeckLink(
  raw: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Promise<DeckImport> {
  const link = parseDeckLink(raw);
  if (!link.ok) return link;
  let res: Response;
  try {
    res = await fetchImpl(API[link.site](link.id), {
      headers: { Accept: 'application/json', 'User-Agent': 'mtg-runner deck import' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, error: 'unreachable' };
  }
  // A missing or private deck answers 404 (or 401/403) in JSON. A 403 in HTML is
  // the bot challenge in front of the API (Moxfield's), not the deck.
  const isJson = (res.headers.get('Content-Type') ?? '').includes('json');
  if (res.status === 404 || ((res.status === 403 || res.status === 401) && isJson)) return { ok: false, error: 'not-found' };
  if (!res.ok) return { ok: false, error: 'unreachable' };
  if (Number(res.headers.get('Content-Length') ?? 0) > MAX_BYTES) return { ok: false, error: 'unreachable' };
  let body: unknown;
  try {
    const text = await res.text();
    if (text.length > MAX_BYTES) return { ok: false, error: 'unreachable' };
    body = JSON.parse(text);
  } catch {
    // a bot challenge page instead of JSON
    return { ok: false, error: 'unreachable' };
  }
  if (!body || typeof body !== 'object') return { ok: false, error: 'unreachable' };
  const out = link.site === 'archidekt'
    ? archidektToDecklist(body as ArchidektDeck)
    : moxfieldToDecklist(body as MoxfieldDeck);
  return out ? { ok: true, ...out } : { ok: false, error: 'empty' };
}

export function importResponse(result: DeckImport): { status: number; body: unknown } {
  if (result.ok) return { status: 200, body: { name: result.name, decklistText: result.decklistText } };
  const status = result.error === 'unreachable' ? 502 : result.error === 'not-found' ? 404 : 422;
  return { status, body: { error: result.error } };
}
