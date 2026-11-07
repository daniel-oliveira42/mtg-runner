/**
 * The tokens a deck can make, for the table's token window: every token a
 * card's script creates plus every token Scryfall relates to the card
 * (`all_parts`), so a pasted deck with no scripts still gets suggestions.
 *
 * Pure on purpose: `scripts/build-deck.ts` (catalog) and
 * `scripts/sync-cards-d1.ts` (D1, which the edge resolver reads for pasted
 * decks and the deck workshop) feed it rows and get the same answer.
 */
import { collectTokenSpecs, TOKEN_PALETTE, tokenArtId, tokenOracleId, type CardDefinition, type OracleId, type TokenSpec } from '@mtg-runner/engine';

/** One token a card makes, with the art its printing (or the curated pick) carries. */
export interface CardToken {
  spec: TokenSpec;
  art?: string;
}

/** Which face of a token printing the relation means: a double-faced token names one of its two. */
export function tokenFaceIndex(def: CardDefinition, name?: string): number {
  const wanted = name?.toLowerCase();
  const i = wanted ? def.faces.findIndex((f) => f.name.toLowerCase() === wanted) : -1;
  return i >= 0 ? i : 0;
}

/**
 * Every face a relation means. Most name one face; a relation to a Role pair
 * names the whole printing ("Wicked // Cursed"), and the card may make
 * either, so both are offered.
 */
export function tokenFaceIndices(def: CardDefinition, name?: string): number[] {
  const wanted = name?.toLowerCase();
  const named = wanted ? def.faces.findIndex((f) => f.name.toLowerCase() === wanted) : -1;
  if (named >= 0) return [named];
  if (wanted && def.faces.length > 1 && def.name.toLowerCase() === wanted) return def.faces.map((_, i) => i);
  return [0];
}

/** A Scryfall token printing → the spec the table creates. Null for one with no card type ("Copy"). */
export function toTokenSpec(def: CardDefinition, name?: string): TokenSpec | null {
  return toTokenSpecAt(def, tokenFaceIndex(def, name));
}

/** The spec of one face of a token printing. */
export function toTokenSpecAt(def: CardDefinition, faceIndex: number): TokenSpec | null {
  const face = def.faces[faceIndex];
  if (!face || face.types.length === 0) return null;
  return {
    name: face.name,
    colors: [...face.colors],
    types: [...face.types],
    subtypes: [...face.subtypes],
    ...(face.power !== undefined ? { power: face.power } : {}),
    ...(face.toughness !== undefined ? { toughness: face.toughness } : {}),
    keywords: [...face.keywords],
    ...(face.supertypes.length ? { supertypes: [...face.supertypes] } : {}),
  };
}

const sorted = (xs: readonly string[]) => [...xs].map((x) => x.toLowerCase()).sort().join(',');

/** Same printed token, ignoring keywords and text: what a relation and a script spec share. */
function sameToken(a: TokenSpec, b: TokenSpec): boolean {
  return (
    a.name.toLowerCase() === b.name.toLowerCase() &&
    a.power === b.power &&
    a.toughness === b.toughness &&
    sorted(a.colors) === sorted(b.colors) &&
    sorted(a.types) === sorted(b.types) &&
    sorted(a.subtypes) === sorted(b.subtypes)
  );
}

/**
 * The tokens one card makes: its script's specs first, then its Scryfall
 * relations. A relation that matches a script spec (or the engine's palette)
 * takes that spec, so a related Treasure keeps its mana ability and the deck
 * never offers two Treasures. Curated art (`TOKEN_ART`) wins over the
 * relation's printing: it was picked by hand.
 */
export function cardTokens(
  def: CardDefinition,
  parts: readonly CardToken[],
  curatedArt: (artId: OracleId) => string | undefined = () => undefined,
): CardToken[] {
  const scripted = collectTokenSpecs(def);
  const known = [...scripted, ...TOKEN_PALETTE];
  const out = new Map<OracleId, CardToken>();
  const add = (spec: TokenSpec, art?: string) => {
    const id = tokenOracleId(spec);
    const pic = curatedArt(tokenArtId(spec)) ?? out.get(id)?.art ?? art;
    out.set(id, { spec, ...(pic ? { art: pic } : {}) });
  };
  for (const spec of scripted) add(spec);
  for (const part of parts) add(known.find((k) => sameToken(k, part.spec)) ?? part.spec, part.art);
  return [...out.values()];
}

/**
 * A deck's tokens from its cards' lists → the bundle's `tokens` and the art to
 * merge into its `art`. Art goes under the token's full id (what a created
 * token carries) and, when free, under its art key (`tokenArtId`), the
 * fallback a script variant of the same name and P/T reaches.
 */
export function deckTokens(perCard: readonly (readonly CardToken[])[]): { tokens: TokenSpec[]; art: Record<OracleId, string> } {
  const byId = new Map<OracleId, CardToken>();
  for (const list of perCard) {
    for (const t of list) {
      const id = tokenOracleId(t.spec);
      const prev = byId.get(id);
      if (!prev) byId.set(id, t);
      else if (!prev.art && t.art) byId.set(id, { ...prev, art: t.art });
    }
  }
  const art: Record<OracleId, string> = {};
  for (const [id, t] of byId) {
    if (!t.art) continue;
    art[id] = t.art;
    art[tokenArtId(t.spec)] ??= t.art;
  }
  return { tokens: [...byId.values()].map((t) => t.spec), art };
}
