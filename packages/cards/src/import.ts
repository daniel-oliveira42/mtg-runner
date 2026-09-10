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
 *   4. Images are NOT downloaded here: the app fetches `image_url` lazily on first display,
 *      caches to data/images/<print_id>.jpg, and respects Scryfall's rate guidance (≤10 req/s,
 *      identify with a User-Agent). This is what removes the EDHPlay rate-limit problem:
 *      the bulk file is one download; images are cached once.
 *
 * Runtime: Node (dev tooling) with `node:sqlite` (Node 22.5+, experimental) or better-sqlite3.
 * The Tauri app reads the same file through tauri-plugin-sql.
 */
import { toCardDefinition, isWantedPrinting, isCommanderLegal, imageUrl, type ScryfallCard } from './scryfall';

export interface ImportRow {
  cards: { oracle_id: string; name: string; layout: string; color_identity: string; commander_legal: number; definition_json: string };
  faces: { oracle_id: string; face_index: number; name: string; mana_cost: string | null; type_line: string; oracle_text: string; power: string | null; toughness: string | null }[];
  printing: { print_id: string; oracle_id: string; set_code: string; collector_number: string; image_url: string | null; image_url_back: string | null };
}

/** Pure mapping used by the importer; tested without a database. */
export function toRows(card: ScryfallCard): ImportRow | null {
  if (!isWantedPrinting(card)) return null;
  const def = toCardDefinition(card);
  /*
   * Secret Lair sticker sheets, art cards and the like have a type line of
   * "Card" or "Stickers"; planes, schemes and vanguards parse to nothing the
   * engine models either. No recognized type = not a playable card = not ours.
   */
  if (!def.faces.some((f) => f.types.length > 0)) return null;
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
  };
}
