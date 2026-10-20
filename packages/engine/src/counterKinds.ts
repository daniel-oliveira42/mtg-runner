/**
 * Counter kinds a card menu suggests (polimento 2.2): a fixed list of common
 * ones plus whatever the oracle text of a deck's cards names ("put a charge
 * counter", "with three oil counters"). Plain text work, no state: the room
 * runs it over a seat's own decklist, the client over the bundle it plays.
 */
import type { CardDefinition } from './cards';
import { SUPPORTED_KEYWORDS } from './effects';
import { normalizeCounterName } from './ptCounters';

/** Offered on every card, whatever the deck says. */
export const COMMON_COUNTER_KINDS: readonly string[] = [
  '+1/+1', '-1/-1', 'loyalty', 'charge', 'lore', 'time', 'stun', 'shield', 'oil', 'quest', 'level', 'defense',
];

// the word before "counter" that is not a kind: articles, numbers, "number of counters", "then counter it"
const NOT_A_KIND = new Set([
  'a', 'an', 'the', 'that', 'those', 'these', 'this', 'each', 'any', 'all', 'of', 'more', 'less', 'no', 'many', 'number',
  'x', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'additional', 'its', 'their',
  'his', 'her', 'your', 'with', 'and', 'or', 'then', 'may', 'to', 'also', 'instead', 'would', 'could', 'not', 'can',
  'kind', 'different', 'same', 'such', 'other', 'another', 'twice', 'double',
  // counters a player has, not a card: the kit holds those
  'poison', 'energy', 'experience', 'rad', 'ticket',
]);

/** The counter kinds `text` names, in the engine's spelling ("+1/+1", "charge"). */
export function counterKindsInText(text: string): string[] {
  const out = new Set<string>();
  const re = /([+-]\d+\/[+-]\d+|[a-z][a-z'’-]*) counters?\b/g;
  for (const m of text.toLowerCase().replaceAll('−', '-').matchAll(re)) {
    const kind = normalizeCounterName(m[1]!);
    // "Zack Fair's counters": whose counters, not what kind
    if (NOT_A_KIND.has(kind) || SUPPORTED_KEYWORDS.has(kind) || /['’]s$/.test(kind)) continue;
    out.add(kind);
  }
  return [...out];
}

/** Every counter kind the oracle text of `defs` names, sorted. */
export function deckCounterKinds(defs: readonly Pick<CardDefinition, 'faces'>[]): string[] {
  const out = new Set<string>();
  for (const d of defs) for (const f of d.faces) for (const k of counterKindsInText(f.oracleText ?? '')) out.add(k);
  return [...out].sort();
}
