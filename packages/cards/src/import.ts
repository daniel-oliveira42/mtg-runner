/**
 * Import pipeline (M2): Scryfall bulk JSON → data/cards.sqlite.
 *
 *   1. GET https://api.scryfall.com/bulk-data → pick "default_cards" (all printings, ~500 MB)
 *      or "oracle_cards" (one per oracle id, ~150 MB) — start with oracle_cards + a
 *      separate pass for printings you actually own/use.
 *   2. Stream-parse the JSON array (do not JSON.parse 500 MB in one go; use a streaming
 *      parser such as `stream-json`).
 *   3. For each card: isWantedPrinting → toCardDefinition → INSERT cards/faces/printings
 *      inside one transaction per ~5k rows.
 *   4. Images are NOT downloaded here. The client lazy-loads `image_url` from the
 *      Scryfall CDN. The bulk file is one download; JPEGs stay off the repo.
 *
 * Runtime: Node (dev tooling) with `node:sqlite` (Node 22.5+, experimental) or better-sqlite3.
 * The browser client never reads this database; it plays exported deck bundles.
 */
import { toCardDefinition, isWantedPrinting, isCommanderLegal, imageUrl, isTokenPrinting, TOKEN_LAYOUTS, type ScryfallCard } from './scryfall';

export interface ImportRow {
  cards: { oracle_id: string; name: string; layout: string; color_identity: string; commander_legal: number; definition_json: string };
  faces: { oracle_id: string; face_index: number; name: string; mana_cost: string | null; type_line: string; oracle_text: string; power: string | null; toughness: string | null }[];
  printing: { print_id: string; oracle_id: string; set_code: string; collector_number: string; image_url: string | null; image_url_back: string | null };
  /** the tokens Scryfall relates to the card (`all_parts`); the printings themselves come from `pnpm cards:tokens` */
  tokenParts: { oracle_id: string; token_print_id: string; token_name: string }[];
}

/** Pure mapping used by the importer; tested without a database. */
export function toRows(card: ScryfallCard): ImportRow | null {
  if (!isWantedPrinting(card)) return null;
  const row = buildRow(card);
  if (!row) return null;
  const parts = new Map((card.all_parts ?? []).filter((p) => p.component === 'token' || /\bEmblem\b/.test(p.type_line ?? '')).map((p) => [p.id, p]));
  const tokenParts = [...parts.values()].map((p) => ({ oracle_id: row.cards.oracle_id, token_print_id: p.id, token_name: p.name }));
  return { ...row, tokenParts };
}

/**
 * Same conversion as `toRows`, but for a token printing fetched on purpose
 * (`import-token-art.ts`, ADR-053) — `isWantedPrinting` stays as the bulk
 * import's gate and is never asked about a layout it always refuses.
 */
export function toTokenRow(card: ScryfallCard): ImportRow | null {
  if (!isTokenPrinting(card) || card.digital || (card.lang ?? 'en') !== 'en') return null;
  // A token printing filed under a card layout (a `flip` Role pair) is stored
  // as the token layout it is, so every `TOKEN_LAYOUTS` filter downstream
  // keeps it out of card lookups.
  const layout = TOKEN_LAYOUTS.includes(card.layout) ? card.layout : card.card_faces?.length ? 'double_faced_token' : 'token';
  // A double-faced token pairs two tokens that each exist alone too, under
  // the same per-face oracle ids: keyed by its printing, it never overwrites
  // the single token's definition (nor the other way round).
  const row = buildRow(layout === 'double_faced_token' ? { ...card, oracle_id: card.id } : card);
  // `toLayout` has no 'token' case (a real in-game CardDefinition never needs one — `tokenToDefinition`
  // always emits 'normal') and folds it into 'other'; keep the token layout in the DB row so
  // `checkTokenArt` (script-cards.ts) can tell a token printing apart from any other 'other' card.
  return row && { ...row, cards: { ...row.cards, layout } };
}

function buildRow(card: ScryfallCard): ImportRow | null {
  const def = toCardDefinition(card);
  /*
   * Secret Lair sticker sheets, art cards and the like have a type line of
   * "Card" or "Stickers"; planes, schemes and vanguards parse to nothing the
   * engine models either. No recognized type = not a playable card = not ours.
   */
  if (!def.faces.some((f) => f.types.length > 0 || (TOKEN_LAYOUTS.includes(card.layout) && /^Emblem\b/.test(f.typeLine)))) return null;
  return {
    cards: {
      oracle_id: def.oracleId,
      name: def.name,
      layout: def.layout,
      color_identity: def.colorIdentity.join(''),
      commander_legal: isCommanderLegal(card) ? 1 : 0,
      definition_json: JSON.stringify(def),
    },
    faces: def.faces.map((f, i) => ({
      oracle_id: def.oracleId,
      face_index: i,
      name: f.name,
      mana_cost: f.manaCost ?? null,
      type_line: f.typeLine,
      oracle_text: f.oracleText,
      power: f.power?.toString() ?? null,
      toughness: f.toughness?.toString() ?? null,
    })),
    printing: {
      print_id: card.id,
      oracle_id: def.oracleId,
      set_code: card.set ?? '',
      collector_number: card.collector_number ?? '',
      image_url: imageUrl(card, 0) ?? null,
      image_url_back: card.card_faces?.[1] ? (imageUrl(card, 1) ?? null) : null,
    },
    tokenParts: [],
  };
}
