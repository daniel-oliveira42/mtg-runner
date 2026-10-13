import { tr } from '../i18n';
/**
 * Narrowing a pile of cards in the card sheets (library search, graveyard,
 * exile): a text query over name, types and subtypes, and type chips with
 * counts. A card with two types (Artifact Creature) counts under both.
 */
import type { ObjectView } from '@mtg-runner/engine';

type Filterable = Pick<ObjectView, 'name' | 'types' | 'subtypes'>;

export type TypeKey = 'Creature' | 'Land' | 'Instant' | 'Sorcery' | 'Artifact' | 'Enchantment' | 'Planeswalker' | 'other';

const ORDER: TypeKey[] = ['Creature', 'Land', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'other'];

export const TYPE_LABEL: Record<TypeKey, string> = {
  get Creature() { return tr("Criaturas"); },
  get Land() { return tr("Terrenos"); },
  get Instant() { return tr("Instantâneas"); },
  get Sorcery() { return tr("Feitiços"); },
  get Artifact() { return tr("Artefatos"); },
  get Enchantment() { return tr("Encantamentos"); },
  Planeswalker: 'Planeswalkers',
  get other() { return tr("Outras"); },
};

export function matchesQuery(card: Filterable, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return card.name.toLowerCase().includes(q) || [...card.types, ...card.subtypes].some((t) => t.toLowerCase().includes(q));
}

export function typeKeys(card: Filterable): TypeKey[] {
  const keys = ORDER.filter((k) => k !== 'other' && (card.types as string[]).includes(k));
  return keys.length > 0 ? keys : ['other'];
}

export function matchesType(card: Filterable, type: TypeKey | null): boolean {
  return type === null || typeKeys(card).includes(type);
}

export interface TypeBucket {
  key: TypeKey;
  label: string;
  count: number;
}

/** chips for the types present, in a fixed order; empty types are left out */
export function typeBuckets(cards: readonly Filterable[]): TypeBucket[] {
  const counts = new Map<TypeKey, number>();
  for (const c of cards) for (const k of typeKeys(c)) counts.set(k, (counts.get(k) ?? 0) + 1);
  return ORDER.filter((k) => counts.has(k)).map((key) => ({ key, label: TYPE_LABEL[key], count: counts.get(key)! }));
}
