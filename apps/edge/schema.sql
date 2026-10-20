-- D1 schema for online decklist import (V1.4 I1, ADR-054).
--
-- Narrow on purpose: this is resolution by name, not the deck builder's live
-- search (that's `packages/cards/schema.sql` + FTS5, reserved for the Tauri
-- app + tauri-plugin-sql, ADR-011). One row per oracle card, `definition_json`
-- already carrying its script (mirrors `packages/cards/src/db.ts`'s
-- `getDefinition()` output) so a resolve is a lookup, not a join across
-- cards/faces/scripts. Populated by `pnpm cards:sync-d1` from the local
-- `data/cards.sqlite` — this table is derived, not a second source of truth.

CREATE TABLE IF NOT EXISTS cards (
  oracle_id       TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  definition_json TEXT NOT NULL,          -- engine CardDefinition, script already attached per face
  art             TEXT,                   -- Scryfall CDN URL
  art_back        TEXT,                   -- back face art, DFCs (ADR-032)
  is_land         INTEGER NOT NULL DEFAULT 0,
  scripted        INTEGER NOT NULL DEFAULT 0   -- face 0 carries a non-manual script
);

-- Name (card name OR face-0 name, lowercased) → oracle_id. Two rows per card
-- when those differ (DFC/split), same lookup `getCardByName` already does.
CREATE TABLE IF NOT EXISTS card_names (
  name_lower TEXT PRIMARY KEY,
  oracle_id  TEXT NOT NULL REFERENCES cards(oracle_id)
);

-- The tokens each card makes, already resolved by `pnpm cards:sync-d1`
-- (`packages/cards/src/cardTokens.ts`: script specs, Scryfall `all_parts`,
-- curated art). The resolver merges a deck's rows into `DeckBundle.tokens`.
CREATE TABLE IF NOT EXISTS card_tokens (
  oracle_id  TEXT NOT NULL REFERENCES cards(oracle_id),
  token_id   TEXT NOT NULL,               -- tokenOracleId(spec), the created token's identity
  spec_json  TEXT NOT NULL,               -- engine TokenSpec
  art        TEXT,                        -- Scryfall CDN URL
  PRIMARY KEY (oracle_id, token_id)
);

-- Related emblems are command-zone objects, not permanent tokens.
CREATE TABLE IF NOT EXISTS card_emblems (
  oracle_id TEXT NOT NULL REFERENCES cards(oracle_id),
  emblem_id TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  art TEXT,
  PRIMARY KEY (oracle_id, emblem_id)
);
