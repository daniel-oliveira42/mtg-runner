/**
 * A deck bundle: everything one deck needs to be played, exported from
 * data/cards.sqlite by `pnpm cards:deck` (see scripts/build-deck.ts).
 *
 * Why a bundle and not a live query (ADR-011): the app runs both in the browser
 * (`pnpm dev`) and in Tauri, and SQLite exists only on the Tauri side. A bundle
 * is plain JSON plus static images, so both loops render exactly the same table.
 * The database stays the source of truth for the deck builder, which is the
 * feature that actually needs live search.
 */
import type { CardDefinition, DeckList, OracleId } from '@mtg-runner/engine';

export interface DeckBundle {
  name: string;
  /** the engine's decklist: counts by oracle id, plus the commander(s) */
  list: DeckList;
  /** every CardDefinition the list references, scripts already attached */
  defs: CardDefinition[];
  /** oracleId → image file under /cards/, absent when the art was not cached */
  art: Record<OracleId, string>;
  /** how many of the nonland cards carry a script (a bot can only cast those) */
  stats: { total: number; distinct: number; scripted: number; unscripted: number };
}

export const artUrl = (bundle: DeckBundle, oracleId: OracleId): string | undefined => {
  const file = bundle.art[oracleId];
  return file ? `${import.meta.env.BASE_URL}cards/${file}` : undefined;
};
