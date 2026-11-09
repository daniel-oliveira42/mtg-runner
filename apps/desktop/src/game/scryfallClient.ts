import { tr } from '../i18n';
/**
 * Live card search for the workshop, straight from the browser to Scryfall's
 * public API (same precedent as printings, ADR-055: ask Scryfall live instead
 * of mirroring its tables). Scryfall asks for 50–100 ms between requests and
 * no hammering, so every call goes through one queue; answers are cached in
 * memory for the session. Search only — whether a card can be PLAYED is
 * decided later by the edge resolving the decklist against D1.
 */
import type { Color } from '@mtg-runner/engine';
import type { PrintHint } from '@mtg-runner/cards/decklist';
import type { CardMeta } from './deckBuild';

const API = 'https://api.scryfall.com';
const SPACING_MS = 100;
const TIMEOUT_MS = 8_000;
/** `/cards/collection` takes at most 75 identifiers per request */
const COLLECTION_BATCH = 75;
/**
 * A search page holds 175 cards; a basic land has several hundred paper
 * printings, so the art picker follows `next_page` — up to this many pages.
 */
const MAX_PRINT_PAGES = 10;

interface ScryfallFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  image_uris?: { normal?: string };
}

export interface ScryfallCard {
  name: string;
  mana_cost?: string;
  cmc?: number;
  type_line?: string;
  oracle_text?: string;
  color_identity?: string[];
  image_uris?: { normal?: string };
  card_faces?: ScryfallFace[];
  set?: string;
  set_name?: string;
  collector_number?: string;
  released_at?: string;
}

/** One printing of a card, as the workshop's art picker offers it. */
export interface CardPrinting {
  /** upper case, the way Moxfield exports it */
  set: string;
  number: string;
  setName: string;
  released?: string;
  image: string;
}

/**
 * What a decklist line can carry (`parseDecklist`'s `PRINTING`): a set code
 * of 2-6 alphanumerics and a plain collector number. A printing outside that
 * ("230†") would turn its line into an unknown card name, so it isn't offered.
 */
const LINE_SET = /^[A-Za-z0-9]{2,6}$/;
const LINE_NUMBER = /^[A-Za-z0-9★-]+$/;

const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

/**
 * A Scryfall card → what the workshop keeps. Double-faced and split cards
 * carry cost, type and image per face; the front face is what you cast.
 */
export function toMeta(card: ScryfallCard): CardMeta {
  const front = card.card_faces?.[0];
  const manaCost = card.mana_cost || front?.mana_cost || undefined;
  const typeLine = front?.type_line ?? card.type_line ?? '';
  const oracleText = card.oracle_text ?? card.card_faces?.map((f) => f.oracle_text ?? '').join('\n//\n');
  const image = card.image_uris?.normal ?? front?.image_uris?.normal;
  const print = card.set && card.collector_number ? { set: card.set.toUpperCase(), number: card.collector_number } : undefined;
  return {
    name: card.name,
    ...(manaCost ? { manaCost } : {}),
    cmc: card.cmc ?? 0,
    typeLine,
    colorIdentity: COLORS.filter((c) => card.color_identity?.includes(c)),
    ...(oracleText ? { oracleText } : {}),
    ...(image ? { image } : {}),
    ...(print ? { print } : {}),
  };
}

export function toPrinting(card: ScryfallCard): CardPrinting | null {
  const image = card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal;
  if (!image || !card.set || !card.collector_number) return null;
  if (!LINE_SET.test(card.set) || !LINE_NUMBER.test(card.collector_number)) return null;
  return {
    set: card.set.toUpperCase(),
    number: card.collector_number,
    setName: card.set_name ?? card.set.toUpperCase(),
    ...(card.released_at ? { released: card.released_at } : {}),
    image,
  };
}

/**
 * The art picker's set search: every word of the query has to show up in the
 * set's name, its code or the year it came out. Order is kept (newest first).
 */
export function filterPrintings(printings: readonly CardPrinting[], query: string): CardPrinting[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...printings];
  return printings.filter((p) => {
    const haystack = `${p.setName} ${p.set} ${p.released?.slice(0, 4) ?? ''}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/** A card the list holds: its name, and the printing its line names when it names one. */
export interface CollectionRequest {
  name: string;
  print?: PrintHint;
}

const sameName = (asked: string, card: ScryfallCard): boolean =>
  asked.toLowerCase() === card.name.toLowerCase() || asked.toLowerCase() === card.card_faces?.[0]?.name.toLowerCase();

/**
 * The name `/cards/collection` is asked for. It finds a multi-faced card by
 * one face but never by its full "Front // Back" name, which is what most
 * exports write — so the front face goes in that case.
 */
export const lookupName = (name: string): string => {
  const cut = name.indexOf('//');
  return cut > 0 ? name.slice(0, cut).trim() : name;
};

/** A wrong collector number names another card of that set: the name has to match too, as on the edge. */
const isPrinting = (req: CollectionRequest & { print: PrintHint }, card: ScryfallCard): boolean =>
  sameName(req.name, card) &&
  req.print.set.toLowerCase() === card.set?.toLowerCase() &&
  (!req.print.number || req.print.number.toLowerCase() === card.collector_number?.toLowerCase());

export interface ScryfallClient {
  /** Scryfall search syntax, limited to a color identity when one is given */
  search(query: string, identity?: readonly Color[] | null): Promise<CardMeta[]>;
  /**
   * Metadata for the cards of a pasted list. A card whose line names a printing
   * comes back dressed in that printing's image (or in the default one, when
   * Scryfall doesn't know the printing); names Scryfall doesn't know come back in `missing`.
   */
  collection(cards: readonly (string | CollectionRequest)[]): Promise<{ found: CardMeta[]; missing: string[] }>;
  /**
   * every paper printing of a card, newest first: what the art picker offers.
   * A basic land spans several search pages; `onPage` sees the list grow while
   * the rest loads. A later page that fails keeps what came (and asks again next time).
   */
  prints(name: string, onPage?: (soFar: CardPrinting[]) => void): Promise<CardPrinting[]>;
}

/** The query actually sent: `id<=` keeps results inside the commander's colors, `game:paper` drops digital-only cards. */
export function searchQuery(query: string, identity?: readonly Color[] | null): string {
  const parts = [query.trim(), 'game:paper'];
  if (identity) parts.push(`id<=${identity.length ? identity.join('') : 'C'}`);
  return parts.join(' ');
}

export function createScryfallClient(fetchImpl: typeof fetch = (...a) => fetch(...a), now: () => number = Date.now): ScryfallClient {
  const cache = new Map<string, Promise<unknown>>();
  let queue: Promise<unknown> = Promise.resolve();
  let last = 0;

  /** One request at a time, `SPACING_MS` apart. */
  function request<T>(url: string, init?: RequestInit): Promise<T> {
    const run = async (): Promise<T> => {
      const wait = last + SPACING_MS - now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetchImpl(url, { ...init, signal: ctrl.signal, headers: { Accept: 'application/json', ...(init?.headers ?? {}) } });
      } catch {
        clearTimeout(timer);
        throw new Error(tr("Scryfall não respondeu. Verifique a conexão."));
      }
      clearTimeout(timer);
      // a search with no hits is a 404 with an error body — an empty answer, not a failure
      if (res.status === 404) return { data: [] } as T;
      if (!res.ok) throw new Error(tr("Scryfall respondeu {0}.", [res.status]));
      return (await res.json()) as T;
    };
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  }

  function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit) return hit as Promise<T>;
    const p = load();
    cache.set(key, p);
    p.catch(() => cache.delete(key));
    return p;
  }

  /** printings of a card still loading, and who watches the list grow */
  const printsLoading = new Map<string, { soFar: CardPrinting[]; listeners: Set<(soFar: CardPrinting[]) => void> }>();

  async function loadPrints(url: string): Promise<CardPrinting[]> {
    const progress = { soFar: [] as CardPrinting[], listeners: new Set<(soFar: CardPrinting[]) => void>() };
    printsLoading.set(url, progress);
    try {
      let next: string | undefined = url;
      for (let page = 0; next && page < MAX_PRINT_PAGES; page++) {
        let body: { data?: ScryfallCard[]; has_more?: boolean; next_page?: string };
        try {
          body = await request(next);
        } catch (e) {
          if (!progress.soFar.length) throw e;
          // keep the pages that came; the next open asks again
          cache.delete(url);
          break;
        }
        progress.soFar = [...progress.soFar, ...(body.data ?? []).flatMap((c) => toPrinting(c) ?? [])];
        next = body.has_more ? body.next_page : undefined;
        if (next) for (const listener of progress.listeners) listener(progress.soFar);
      }
      return progress.soFar;
    } finally {
      printsLoading.delete(url);
    }
  }

  return {
    search(query, identity) {
      const q = searchQuery(query, identity);
      const url = `${API}/cards/search?order=edhrec&q=${encodeURIComponent(q)}`;
      return cached(url, async () => {
        const body = await request<{ data?: ScryfallCard[] }>(url);
        return (body.data ?? []).map(toMeta);
      });
    },

    async collection(cards) {
      const seen = new Set<string>();
      const unique = cards
        .map((c) => (typeof c === 'string' ? { name: c } : c))
        .filter((c) => !seen.has(c.name.toLowerCase()) && !!seen.add(c.name.toLowerCase()));
      const found: CardMeta[] = [];
      const missing: string[] = [];
      const post = (identifiers: unknown[]) =>
        request<{ data?: ScryfallCard[]; not_found?: { name?: string }[] }>(`${API}/cards/collection`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers }),
        });

      // The printing a line names first; one Scryfall doesn't know falls back to the name.
      const printed = unique.filter((c): c is CollectionRequest & { print: PrintHint } => !!c.print);
      const names = unique.filter((c) => !c.print).map((c) => c.name);
      for (let i = 0; i < printed.length; i += COLLECTION_BATCH) {
        const batch = printed.slice(i, i + COLLECTION_BATCH);
        const body = await post(
          batch.map(({ name, print }) =>
            print.number ? { set: print.set.toLowerCase(), collector_number: print.number } : { set: print.set.toLowerCase(), name: lookupName(name) },
          ),
        );
        for (const req of batch) {
          const card = body.data?.find((c) => isPrinting(req, c));
          if (card) found.push({ ...toMeta(card), name: req.name });
          else names.push(req.name);
        }
      }

      for (let i = 0; i < names.length; i += COLLECTION_BATCH) {
        const batch = names.slice(i, i + COLLECTION_BATCH);
        const body = await post(batch.map((name) => ({ name: lookupName(name) })));
        for (const card of body.data ?? []) {
          const meta = toMeta(card);
          // A list may name only the front face ("Fable of the Mirror-Breaker");
          // Scryfall answers with the full name — keep the list's spelling.
          const asked = batch.find((n) => sameName(n, card));
          found.push(asked ? { ...meta, name: asked } : meta);
        }
        // reported in the list's spelling, as `found` is
        for (const nf of body.not_found ?? []) {
          if (!nf.name) continue;
          const asked = batch.find((n) => lookupName(n).toLowerCase() === nf.name!.toLowerCase());
          missing.push(asked ?? nf.name);
        }
      }
      return { found, missing };
    },

    prints(name, onPage) {
      // `!"…"` is an exact name; a front face alone matches its double-faced card
      const q = `!"${name.replace(/"/g, '')}" game:paper`;
      const url = `${API}/cards/search?unique=prints&order=released&dir=desc&q=${encodeURIComponent(q)}`;
      const loading = cached(url, () => loadPrints(url));
      const progress = printsLoading.get(url);
      // already loaded, or nobody watching: the whole list at once
      if (!onPage || !progress) return loading;
      progress.listeners.add(onPage);
      if (progress.soFar.length) onPage(progress.soFar);
      return loading.finally(() => progress.listeners.delete(onPage));
    },
  };
}

/** The app's one client, so the cache and the request spacing are shared. */
export const scryfall: ScryfallClient = createScryfallClient();
