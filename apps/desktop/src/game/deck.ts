/**
 * A deck bundle: everything one deck needs to be played, exported from
 * data/cards.sqlite by `pnpm cards:deck` (see scripts/build-deck.ts).
 *
 * Why a bundle and not a live query: the client is a browser app, and SQLite
 * exists only in the Node card pipeline. A bundle is plain JSON — list, defs,
 * and Scryfall art URLs — so Pages can ship example decks without hosting WotC
 * JPEGs. The database stays the source of truth for `pnpm cards:deck`.
 */
import type { CardDefinition, DeckList, EmblemSpec, OracleId, PrintId, TokenSpec } from '@mtg-runner/engine';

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
  /**
   * The tokens the deck's cards make: what their scripts create plus what
   * Scryfall relates to them (`all_parts`). Art sits in `art` under
   * `tokenOracleId(spec)` and, when free, under `tokenArtId(spec)`.
   */
  tokens?: TokenSpec[];
  /** Related emblems for manual creation; images are keyed by spec.artId in art. */
  emblems?: EmblemSpec[];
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
