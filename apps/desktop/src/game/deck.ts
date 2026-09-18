/**
 * A deck bundle: everything one deck needs to be played, exported from
 * data/cards.sqlite by `pnpm cards:deck` (see scripts/build-deck.ts).
 *
 * Why a bundle and not a live query (ADR-011): the app runs both in the browser
 * (`pnpm dev`) and in Tauri, and SQLite exists only on the Tauri side. A bundle
 * is plain JSON — list, defs, and Scryfall art URLs — so both loops render the
 * same table and Cloudflare can ship example decks without hosting WotC JPEGs.
 * The database stays the source of truth for the deck builder, which is the
 * feature that actually needs live search.
 */
import type { CardDefinition, DeckList, OracleId, PrintId } from '@mtg-runner/engine';

export interface DeckBundle {
  name: string;
  /** the engine's decklist: counts by oracle id, plus the commander(s) */
  list: DeckList;
  /** every CardDefinition the list references, scripts already attached */
  defs: CardDefinition[];
  /**
   * oracleId → Scryfall CDN URL. Older local exports stored a filename under
   * /cards/; `resolveArtSrc` still accepts those.
   */
  art: Record<OracleId, string>;
  /** oracleId → the back face's image, for double-faced cards (ADR-032) */
  artBack?: Record<OracleId, string>;
  /**
   * printId → Scryfall CDN URL, when the decklist named its printings
   * (ADR-055). Wins over `art` for a card that carries a `printId`, which is
   * what lets two printings of the same card show different art.
   */
  printArt?: Record<PrintId, string>;
  printArtBack?: Record<PrintId, string>;
  /** how many of the nonland cards carry a script (a bot can only cast those) */
  stats: { total: number; distinct: number; scripted: number; unscripted: number };
}

/** Absolute URL as-is; leftover local cache filename → `/cards/<file>`. */
export function resolveArtSrc(src: string | undefined): string | undefined {
  if (!src) return undefined;
  if (/^(https?:)?\/\//i.test(src) || src.startsWith('data:')) return src;
  return `${import.meta.env.BASE_URL ?? '/'}cards/${src}`;
}

export const artUrl = (bundle: DeckBundle, oracleId: OracleId): string | undefined =>
  resolveArtSrc(bundle.art[oracleId]);
