-- Local card database (SQLite). Built by `pnpm --filter @mtg-runner/cards import`.
-- One row per ORACLE card in `cards`, one per PRINTING in `printings`, scripts by oracle id.
-- FTS5 over names and oracle text for the deck builder search.

CREATE TABLE IF NOT EXISTS cards (
  oracle_id        TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  layout           TEXT NOT NULL,
  color_identity   TEXT NOT NULL,          -- e.g. "RG"
  commander_legal  INTEGER NOT NULL DEFAULT 0,
  definition_json  TEXT NOT NULL           -- engine CardDefinition without scripts
);

CREATE TABLE IF NOT EXISTS faces (
  oracle_id   TEXT NOT NULL REFERENCES cards(oracle_id),
  face_index  INTEGER NOT NULL,
  name        TEXT NOT NULL,
  mana_cost   TEXT,
  mana_value  INTEGER NOT NULL DEFAULT 0,
  type_line   TEXT NOT NULL,
  oracle_text TEXT NOT NULL DEFAULT '',
  power       TEXT,
  toughness   TEXT,
  PRIMARY KEY (oracle_id, face_index)
);

CREATE TABLE IF NOT EXISTS printings (
  print_id          TEXT PRIMARY KEY,      -- Scryfall id
  oracle_id         TEXT NOT NULL REFERENCES cards(oracle_id),
  set_code          TEXT NOT NULL,
  collector_number  TEXT NOT NULL,
  image_url         TEXT,                  -- Scryfall "normal" image, fetched lazily into data/images/<print_id>.jpg
  image_url_back    TEXT
);

-- The tokens Scryfall relates to a card (`all_parts`, component "token"), by
-- token printing. Written by `pnpm cards:import`; the printings themselves
-- (layout "token" / "double_faced_token" in `cards`) by `pnpm cards:tokens`.
CREATE TABLE IF NOT EXISTS token_parts (
  oracle_id       TEXT NOT NULL REFERENCES cards(oracle_id),
  token_print_id  TEXT NOT NULL,
  token_name      TEXT NOT NULL,          -- picks the face of a double-faced token
  PRIMARY KEY (oracle_id, token_print_id)
);

-- Hand-written or transpiled scripts (the JSON effect algebra), keyed by oracle id + face.
CREATE TABLE IF NOT EXISTS scripts (
  oracle_id   TEXT NOT NULL,
  face_index  INTEGER NOT NULL DEFAULT 0,
  script_json TEXT NOT NULL,
  source      TEXT NOT NULL DEFAULT 'manual',   -- 'manual' | 'forge-transpiled'
  verified    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (oracle_id, face_index)
);

CREATE TABLE IF NOT EXISTS decks (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  format      TEXT NOT NULL DEFAULT 'commander',
  list_json   TEXT NOT NULL,               -- engine DeckList
  bot_profile TEXT,                        -- null = human deck; else a bot profile name
  updated_at  TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS faces_fts USING fts5(
  name, oracle_text, type_line, content='faces', content_rowid='rowid'
);

CREATE TRIGGER IF NOT EXISTS faces_ai AFTER INSERT ON faces BEGIN
  INSERT INTO faces_fts(rowid, name, oracle_text, type_line) VALUES (new.rowid, new.name, new.oracle_text, new.type_line);
END;
CREATE TRIGGER IF NOT EXISTS faces_ad AFTER DELETE ON faces BEGIN
  INSERT INTO faces_fts(faces_fts, rowid, name, oracle_text, type_line) VALUES ('delete', old.rowid, old.name, old.oracle_text, old.type_line);
END;

CREATE INDEX IF NOT EXISTS idx_printings_oracle ON printings(oracle_id);
CREATE INDEX IF NOT EXISTS idx_cards_name ON cards(name);
