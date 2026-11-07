/**
 * Scryfall bulk data ("oracle_cards" or "default_cards") → engine CardDefinition.
 * Pure functions: the import pipeline (import.ts) feeds JSON in, SQLite rows out.
 */
import type { CardDefinition, CardFace, CardType, Color, Layout, Supertype } from '@mtg-runner/engine';

/** The subset of a Scryfall card object we read. */
export interface ScryfallCard {
  id: string;
  oracle_id?: string;
  name: string;
  layout: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  power?: string;
  toughness?: string;
  colors?: string[];
  color_identity?: string[];
  keywords?: string[];
  card_faces?: ScryfallFace[];
  image_uris?: { small?: string; normal?: string; large?: string; art_crop?: string };
  legalities?: Record<string, string>;
  set?: string;
  collector_number?: string;
  lang?: string;
  digital?: boolean;
  /** cards Scryfall relates to this one; `component: 'token'` entries are the tokens it makes */
  all_parts?: ScryfallRelatedCard[];
}

export interface ScryfallRelatedCard {
  /** Scryfall id of one specific printing of the related card */
  id: string;
  component: string;
  name: string;
  type_line?: string;
}

export interface ScryfallFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  colors?: string[];
  oracle_id?: string;
  image_uris?: { small?: string; normal?: string; large?: string; art_crop?: string };
}

const SUPERTYPES: readonly Supertype[] = ['Legendary', 'Basic', 'Snow', 'World'];
const TYPES: readonly CardType[] = ['Creature', 'Land', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Battle', 'Kindred'];

export function parseTypeLine(line: string): { supertypes: Supertype[]; types: CardType[]; subtypes: string[] } {
  const [left, right] = line.split(/\s[—-]\s/);
  const words = (left ?? '').split(/\s+/).filter(Boolean);
  const supertypes = words.filter((w): w is Supertype => (SUPERTYPES as readonly string[]).includes(w));
  const types = words.filter((w) => (TYPES as readonly string[]).includes(w) || w === 'Tribal').map((w) => (w === 'Tribal' ? 'Kindred' : w) as CardType);
  const subtypes = (right ?? '').split(/\s+/).filter(Boolean);
  return { supertypes, types, subtypes };
}

function num(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined; // "*" and "1+*" → undefined (characteristic-defining: M1)
}

function toLayout(l: string): Layout {
  switch (l) {
    case 'normal':
    case 'transform':
    case 'modal_dfc':
    case 'split':
    case 'adventure':
    case 'flip':
    case 'meld':
      return l;
    default:
      return 'other';
  }
}

function toFace(f: ScryfallFace, keywords: string[]): CardFace {
  const tl = parseTypeLine(f.type_line ?? '');
  return {
    name: f.name,
    manaCost: f.mana_cost || undefined,
    typeLine: f.type_line ?? '',
    supertypes: tl.supertypes,
    types: tl.types,
    subtypes: tl.subtypes,
    colors: (f.colors ?? []) as Color[],
    power: num(f.power),
    toughness: num(f.toughness),
    keywords: keywords.map((k) => k.toLowerCase()),
    oracleText: f.oracle_text ?? '',
    ...(num(f.loyalty) !== undefined ? { loyalty: num(f.loyalty) } : {}),
  };
}

/**
 * Scryfall only exposes `keywords` on the whole card (union across every
 * face) — `card_faces[i]` has no `keywords` field of its own. For a
 * multi-face card, keep a keyword on a face only when that face's own oracle
 * text mentions it — otherwise a transform card's front face inherits
 * keywords (e.g. flying) that only the back face actually has. Single-face
 * cards skip this filter: the card-level list is already exactly that one
 * face's, and a keyword can appear in a conjugated form the reminder text
 * doesn't use verbatim ("mill" the keyword vs. "mills" in the ability text).
 */
function keywordsForFace(text: string | undefined, allKeywords: string[]): string[] {
  const t = (text ?? '').toLowerCase();
  return allKeywords.filter((k) => new RegExp(`\\b${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t));
}

/** Faces are unscripted by default; scripts are attached later from the scripts table by oracleId + face index. */
export function toCardDefinition(card: ScryfallCard): CardDefinition {
  const oracleId = card.oracle_id ?? card.card_faces?.[0]?.oracle_id ?? card.id;
  const keywords = card.keywords ?? [];
  const faces =
    card.card_faces && card.card_faces.length > 0
      ? card.card_faces.map((f) => toFace(f, keywordsForFace(f.oracle_text, keywords)))
      : [toFace(card, keywords)];
  return {
    oracleId,
    name: card.name,
    layout: toLayout(card.layout),
    faces,
    colorIdentity: (card.color_identity ?? []) as Color[],
  };
}

/** Which image URL the printing uses (Scryfall CDN; the client lazy-loads it). */
export function imageUrl(card: ScryfallCard, faceIndex = 0): string | undefined {
  const face = card.card_faces?.[faceIndex];
  return face?.image_uris?.normal ?? card.image_uris?.normal;
}

export function isCommanderLegal(card: ScryfallCard): boolean {
  return card.legalities?.commander === 'legal' || card.legalities?.commander === 'restricted';
}

/**
 * Skip digital-only and non-English printings for the local DB. `oracle_cards`
 * (the bulk this repo imports) never actually contains token/emblem/art-only
 * objects, but the filter stays defensive in case that ever changes; token art
 * itself comes through a separate, targeted fetch (`pnpm cards:tokens`,
 * ADR-053) that bypasses this filter on purpose — see `import-token-art.ts`.
 */
export function isWantedPrinting(card: ScryfallCard): boolean {
  return (!card.digital || isPaperCard(card)) && (card.lang ?? 'en') === 'en' && card.layout !== 'art_series' && !isTokenPrinting(card);
}

/** Auxiliary printings, excluded from playable card lookups; a double-faced one may carry an emblem. */
export const TOKEN_LAYOUTS: readonly string[] = ['token', 'double_faced_token', 'emblem'];

/**
 * A token or emblem printing, never a card a deck holds. The layout says so
 * for most, but Scryfall files some two-faced tokens (the Wilds of Eldraine
 * Role pairs, "Wicked // Cursed") as `flip`: their "Token …" type line still does.
 */
export function isTokenPrinting(card: ScryfallCard): boolean {
  if (TOKEN_LAYOUTS.includes(card.layout)) return true;
  return /^Token\b/.test(card.type_line ?? card.card_faces?.[0]?.type_line ?? '');
}

/**
 * `oracle_cards` carries one printing per oracle id, and for some old cards
 * that printing is an MTGO reprint (Library of Leng → Masters Edition IV).
 * Dropping it drops the card. Commander legality is a paper verdict — Alchemy
 * and other digital-only designs are `not_legal` there — so any other status
 * means the card exists on cardboard and the digital printing only dresses it.
 */
function isPaperCard(card: ScryfallCard): boolean {
  const status = card.legalities?.commander;
  return status !== undefined && status !== 'not_legal';
}
