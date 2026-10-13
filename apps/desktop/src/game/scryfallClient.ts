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
import type { CardMeta } from './deckBuild';

const API = 'https://api.scryfall.com';
const SPACING_MS = 100;
const TIMEOUT_MS = 8_000;
/** `/cards/collection` takes at most 75 identifiers per request */
const COLLECTION_BATCH = 75;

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
}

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
  return {
    name: card.name,
    ...(manaCost ? { manaCost } : {}),
    cmc: card.cmc ?? 0,
    typeLine,
    colorIdentity: COLORS.filter((c) => card.color_identity?.includes(c)),
    ...(oracleText ? { oracleText } : {}),
    ...(image ? { image } : {}),
  };
}

export interface ScryfallClient {
  /** Scryfall search syntax, limited to a color identity when one is given */
  search(query: string, identity?: readonly Color[] | null): Promise<CardMeta[]>;
  /** metadata for names (a pasted list); names Scryfall doesn't know come back in `missing` */
  collection(names: readonly string[]): Promise<{ found: CardMeta[]; missing: string[] }>;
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

  return {
    search(query, identity) {
      const q = searchQuery(query, identity);
      const url = `${API}/cards/search?order=edhrec&q=${encodeURIComponent(q)}`;
      return cached(url, async () => {
        const body = await request<{ data?: ScryfallCard[] }>(url);
        return (body.data ?? []).map(toMeta);
      });
    },

    async collection(names) {
      const seen = new Set<string>();
      const unique = names.filter((n) => !seen.has(n.toLowerCase()) && !!seen.add(n.toLowerCase()));
      const found: CardMeta[] = [];
      const missing: string[] = [];
      for (let i = 0; i < unique.length; i += COLLECTION_BATCH) {
        const batch = unique.slice(i, i + COLLECTION_BATCH);
        const body = await request<{ data?: ScryfallCard[]; not_found?: { name?: string }[] }>(`${API}/cards/collection`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers: batch.map((name) => ({ name })) }),
        });
        for (const card of body.data ?? []) {
          const meta = toMeta(card);
          // A list may name only the front face ("Fable of the Mirror-Breaker");
          // Scryfall answers with the full name — keep the list's spelling.
          const asked = batch.find(
            (n) => n.toLowerCase() === card.name.toLowerCase() || n.toLowerCase() === card.card_faces?.[0]?.name.toLowerCase(),
          );
          found.push(asked ? { ...meta, name: asked } : meta);
        }
        for (const nf of body.not_found ?? []) if (nf.name) missing.push(nf.name);
      }
      return { found, missing };
    },
  };
}

/** The app's one client, so the cache and the request spacing are shared. */
export const scryfall: ScryfallClient = createScryfallClient();
