/**
 * Hand-picked Scryfall art for the fichas (tokens) the decks create (ADR-053).
 *
 * Scryfall reprints most tokens many times, each with a different piece of
 * art, and a token has no oracle text to lock the "right" printing against —
 * so, unlike `scripts.ts`, this is not verified byte-for-byte. Each entry is a
 * `printId` (Scryfall's card `id` for one specific printing) chosen by hand
 * once, plus the token's own name; `pnpm cards:script` still refuses an entry
 * whose print no longer exists, isn't a token, or whose name no longer
 * matches (a Scryfall id was reused, or the entry was mistyped).
 *
 * Keyed by `tokenOracleId(spec)` — the same synthetic id the in-game token
 * object carries as its `oracleId` — so `scripts/build-deck.ts` can drop the
 * resolved image straight into the bundle's `art` map, the exact path real
 * card art already takes (`apps/desktop/src/game/setup.ts`'s `artOf`).
 *
 * A copy token (`TokenSpec.copyOf`, ADR-029) is never looked up here — it
 * wears the copied card's own art instead.
 *
 * Known gap: `tokenOracleId` folds power/toughness into the id but not color
 * (only a copy token's id carries its full "shape"), so two same-named,
 * same-P/T tokens of different colors collide on one entry here and show the
 * same art — e.g. the green, black and black-green "Insect" tokens across the
 * decks all render with the green Insect's art. Harmless for bug tokens; would
 * need `tokenOracleId` itself to grow color into the plain-token id to fix.
 */
export interface TokenArtEntry {
  /** Scryfall's card `id` for the exact printing chosen. */
  printId: string;
  /** the token's name, checked against the printing at validation time. */
  name: string;
}

export const TOKEN_ART: Record<string, TokenArtEntry> = {
  'token:human-soldier-1-1': { printId: '6007af81-4541-4b55-90ea-03d365362ae5', name: 'Human Soldier' }, // W 1/1 — THOB #2
  'token:human-1-1': { printId: '5054bb15-ddd5-4e5e-a9fd-6bdf255f7fd3', name: 'Human' }, // W 1/1 — TTDC #5
  'token:human-knight-2-2': { printId: '491fc1c3-a46e-4cfd-a749-57f4c96f6aea', name: 'Human Knight' }, // R 2/2 — TLTC #9
  'token:knight-3-1': { printId: 'a7758a0b-9e85-4b4a-bf1c-ffcc6761dbad', name: 'Knight' }, // R 3/1 — TFIN #10
  'token:angel-4-4': { printId: '9864812a-b3b1-4e12-8737-0795cdff994c', name: 'Angel' }, // W 4/4 — TMSC #20
  'token:angel-3-3': { printId: 'd3d8c502-e053-425f-ba40-27a627ca12a0', name: 'Angel' }, // W 3/3 — TOTJ #2
  'token:elephant-3-3': { printId: 'e96f22c0-b9c8-418a-8224-e7d0b2841bd2', name: 'Elephant' }, // G 3/3 — TMSC #28
  'token:dinosaur-3-1': { printId: 'c75c01ea-427d-4401-b5b0-166e87c4585e', name: 'Dinosaur' }, // R 3/1 — TOTJ #9
  'token:thrull-1-1': { printId: 'dc5604c5-4fff-4bb6-bf6d-69027e4eeb21', name: 'Thrull' }, // B 1/1 — TCMM #18
  'token:eldrazi-spawn-0-1': { printId: 'c74a7492-ed7b-4037-aa5c-bcfabe4c8951', name: 'Eldrazi Spawn' }, // C 0/1 — PLST TMH3-2
  'token:treasure': { printId: 'd1892b78-7663-4cbd-a732-9a4b0b18d4c8', name: 'Treasure' }, // THOB #13
  'token:food': { printId: '276dedb8-3d41-499c-8804-bb1471fcb06f', name: 'Food' }, // SLD #2551
  'token:clue': { printId: '5e644586-888f-4e2e-8d66-8aa02bd79ec1', name: 'Clue' }, // TMSH #17
  'token:lander': { printId: '85ef1950-219f-401b-8ff5-914f9aaec122', name: 'Lander' }, // TEOE #8
  'token:blood': { printId: '6b563165-b97f-42c6-82a8-65d8ee69e381', name: 'Blood' }, // SLD #2180
  'token:servo-1-1': { printId: '57890ef7-9006-47b9-9f8b-42b665123607', name: 'Servo' }, // 1/1 — TTDC #31
  'token:insect-1-1': { printId: 'e5aa36ec-5f3a-405d-9a65-5a56a44dcee3', name: 'Insect' }, // G 1/1 — also stands in for the B and BG Insect tokens, see header
  'token:snake-1-1': { printId: '62340bbb-cff0-48c1-8854-235340e80477', name: 'Snake' }, // B 1/1 — TSOC #11
  'token:faerie-rogue-1-1': { printId: '096cbccf-cd00-49d6-9885-54ba68667c27', name: 'Faerie Rogue' }, // B 1/1 — PLST TWOC-11
  'token:zombie-2-2': { printId: 'b0d6fd21-48f0-4151-9671-762c25d95592', name: 'Zombie' }, // B 2/2 — TSOC #12, also the "decayed" Zombie variant
  'token:shapeshifter-3-2': { printId: 'b66aadb2-cbbb-4150-b4b4-bb0dc5327394', name: 'Shapeshifter' }, // C 3/2 — TMSC #18
  'token:zombie-army-0-0': { printId: '177beb03-072c-462c-b816-d706d4d40b5f', name: 'Zombie Army' }, // B 0/0 — TDRC #8
  'token:rebel-2-2': { printId: '6afbbdad-aeed-428a-b840-c33f59a18d0b', name: 'Rebel' }, // R 2/2 — TFIC #7
  'token:warrior-1-1': { printId: '3053e02b-7157-4fb6-9427-d64a68ea29c3', name: 'Warrior' }, // W 1/1 — SLD #1752
  'token:plant-0-1': { printId: '3db07715-d315-4361-8af5-ce68d20e6c08', name: 'Plant' }, // G 0/1 — TECC #5
  'token:beast-3-3': { printId: '62facbb8-1a83-4731-b515-0f7759ee8c3b', name: 'Beast' }, // G 3/3 — TMSC #27
  'token:beast-4-4': { printId: 'eb243b20-85e6-4eba-9403-42272975e8a5', name: 'Beast' }, // G 4/4 — TEOC #6
  'token:elemental-5-5': { printId: '1ab6cab4-a3a5-4b48-832a-1d486e8094a5', name: 'Elemental' }, // RG 5/5 — TECC #9
  'token:elemental-5-3': { printId: '0b0229d7-8635-4509-b141-12787af32855', name: 'Elemental' }, // G 5/3 — TEOC #7
  'token:pest-1-1': { printId: '40b22872-7b7b-4a6d-a343-4152e552b00a', name: 'Pest' }, // BG 1/1 — TSOS #9
  'token:spirit-1-1': { printId: '6f5a5786-e2be-4bb0-b971-81d1d5cc8f52', name: 'Spirit' }, // W 1/1 — TSOC #6
  'token:zombie-druid-2-2': { printId: 'f10d5813-7818-43e8-b08d-4ed8c54d0366', name: 'Zombie Druid' }, // B 2/2 — TTDM #10, engine's manual TOKEN_PALETTE
  'token:bear-2-2': { printId: '31661af9-a40a-418c-82e3-b74aa14cc7c4', name: 'Bear' }, // G 2/2 — THOB #7, engine's manual TOKEN_PALETTE
};
