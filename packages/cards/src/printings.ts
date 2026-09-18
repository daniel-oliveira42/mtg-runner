/**
 * Printing → art, resolved live against Scryfall (ADR-055).
 *
 * A decklist line can name the printing it was built with; the local database
 * and D1 only ever hold ONE printing per oracle id (the `oracle_cards` bulk),
 * so the named one is fetched on demand instead of importing every printing of
 * every card (~450 MB bulk locally, ~100k rows in D1, whose free tier writes
 * 100k rows/day). Same `/cards/collection` endpoint `pnpm cards:tokens` already
 * uses (ADR-053), up to 75 identifiers per request.
 *
 * Pure like `decklist.ts` — no `node:*` — because it runs both in
 * `scripts/build-deck.ts` and in the edge Worker.
 */
import { imageUrl, type ScryfallCard } from './scryfall';

export interface PrintingHint {
  /** the card name, used as the identifier when the line has no collector number */
  name: string;
  set: string;
  number?: string;
}

export interface PrintingArt {
  printId: string;
  oracleId: string;
  art?: string;
  artBack?: string;
}

export interface FetchPrintingArtOptions {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  /** hard ceiling on printings looked up in one call (default 150 = 2 requests) */
  maxLookups?: number;
  signal?: AbortSignal;
}

export interface PrintingArtResult {
  byKey: Map<string, PrintingArt>;
  /** hints that were asked for but came back unusable (404, network error, cap) */
  failed: number;
}

const BATCH = 75;
const DEFAULT_MAX_LOOKUPS = 150;
const DEFAULT_UA = 'mtg-runner (local playtest tool; contact via github)';
const ENDPOINT = 'https://api.scryfall.com/cards/collection';

/** Stable key for a hint — what callers look results up by. */
export function printKey(h: PrintingHint): string {
  return `${h.set.toLowerCase()}/${h.number?.toLowerCase() ?? `name:${h.name.toLowerCase()}`}`;
}

type Identifier = { set: string; collector_number: string } | { set: string; name: string };

function identifierOf(h: PrintingHint): Identifier {
  const set = h.set.toLowerCase();
  return h.number ? { set, collector_number: h.number } : { set, name: h.name };
}

function artOf(card: ScryfallCard): { art?: string; artBack?: string } {
  const art = imageUrl(card, 0);
  const artBack = card.card_faces && card.card_faces.length > 1 ? imageUrl(card, 1) : undefined;
  return { ...(art ? { art } : {}), ...(artBack ? { artBack } : {}) };
}

/**
 * Scryfall answers in request order but omits what it could not find, so the
 * response is matched back by set + collector number (or set + name), never by
 * position.
 */
function keyOfCard(card: ScryfallCard, wanted: Map<string, PrintingHint>): string | undefined {
  const set = (card.set ?? '').toLowerCase();
  const byNumber = `${set}/${(card.collector_number ?? '').toLowerCase()}`;
  if (wanted.has(byNumber)) return byNumber;
  const byName = `${set}/name:${card.name.toLowerCase()}`;
  return wanted.has(byName) ? byName : undefined;
}

export async function fetchPrintingArt(
  hints: readonly PrintingHint[],
  opts: FetchPrintingArtOptions = {},
): Promise<PrintingArtResult> {
  const byKey = new Map<string, PrintingArt>();
  const wanted = new Map<string, PrintingHint>();
  for (const h of hints) {
    const key = printKey(h);
    if (!wanted.has(key)) wanted.set(key, h);
  }
  if (wanted.size === 0) return { byKey, failed: 0 };

  const doFetch = opts.fetchImpl ?? fetch;
  const max = opts.maxLookups ?? DEFAULT_MAX_LOOKUPS;
  const keys = [...wanted.keys()];
  const capped = keys.slice(0, max);
  let failed = keys.length - capped.length;

  for (let i = 0; i < capped.length; i += BATCH) {
    const slice = capped.slice(i, i + BATCH);
    const identifiers = slice.map((k) => identifierOf(wanted.get(k)!));
    try {
      const res = await doFetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'User-Agent': opts.userAgent ?? DEFAULT_UA,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ identifiers }),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (!res.ok) {
        failed += slice.length;
        continue;
      }
      const body = (await res.json()) as { data?: ScryfallCard[] };
      let found = 0;
      for (const card of body.data ?? []) {
        const key = keyOfCard(card, wanted);
        if (!key || byKey.has(key)) continue;
        const oracleId = card.oracle_id ?? card.card_faces?.[0]?.oracle_id;
        if (!oracleId) continue;
        byKey.set(key, { printId: card.id, oracleId, ...artOf(card) });
        found++;
      }
      failed += slice.length - found;
    } catch {
      // Scryfall down, timeout, aborted: the caller keeps the art it already has.
      failed += slice.length;
    }
  }

  return { byKey, failed };
}
