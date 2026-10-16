/**
 * The token window's free form (polimento 1.4b) as plain data, and the short
 * label a token chip shows. Kept out of the component so the rules — what makes
 * a valid token, how subtypes and the default name are read — are testable.
 */
import { COLORS, type CardType, type Color, type TokenSpec } from '@mtg-runner/engine';
import { tr } from '../i18n';
import { KEYWORD_LABEL } from './statusItems';

export const TOKEN_KINDS = ['creature', 'artifactCreature', 'enchantmentCreature', 'artifact', 'enchantment', 'land'] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

const KIND_TYPES: Record<TokenKind, CardType[]> = {
  creature: ['Creature'],
  artifactCreature: ['Artifact', 'Creature'],
  enchantmentCreature: ['Enchantment', 'Creature'],
  artifact: ['Artifact'],
  enchantment: ['Enchantment'],
  land: ['Land'],
};

export const KIND_LABEL: Record<TokenKind, string> = {
  get creature() { return tr("Criatura"); },
  get artifactCreature() { return tr("Artefato Criatura"); },
  get enchantmentCreature() { return tr("Encantamento Criatura"); },
  get artifact() { return tr("Artefato"); },
  get enchantment() { return tr("Encantamento"); },
  get land() { return tr("Terreno"); },
};

/** The keywords the free form offers as toggles: the ones the table already names. */
export const FORM_KEYWORDS: readonly string[] = Object.keys(KEYWORD_LABEL);

export interface FreeToken {
  name: string;
  power: string;
  toughness: string;
  colors: Color[];
  kind: TokenKind;
  /** as typed: "Human Soldier" or "Human, Soldier" */
  subtypes: string;
  keywords: string[];
}

export const EMPTY_FREE_TOKEN: FreeToken = { name: '', power: '1', toughness: '1', colors: [], kind: 'creature', subtypes: '', keywords: [] };

export const isCreatureKind = (kind: TokenKind) => KIND_TYPES[kind].includes('Creature');

const capitalize = (word: string) => word.charAt(0).toLocaleUpperCase() + word.slice(1);

/** Subtypes are words: commas or spaces split them, each starts upper-case. */
export function parseSubtypes(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean).map(capitalize);
}

const whole = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null);

/**
 * The spec the form describes, or null while it cannot make a token: no name
 * and no subtype to name it after, or a creature without a whole P/T. A
 * printed token is named after its subtypes, so either field fills the other:
 * an empty name reads the subtypes, empty subtypes read the name ("Goblin").
 */
export function freeTokenSpec(form: FreeToken): TokenSpec | null {
  const typed = parseSubtypes(form.subtypes);
  const name = form.name.trim() || typed.join(' ');
  if (!name) return null;
  const subtypes = typed.length > 0 ? typed : parseSubtypes(name);
  const spec: TokenSpec = {
    name,
    colors: COLORS.filter((c) => form.colors.includes(c)),
    types: [...KIND_TYPES[form.kind]],
    subtypes,
    keywords: FORM_KEYWORDS.filter((k) => form.keywords.includes(k)),
  };
  if (!isCreatureKind(form.kind)) return spec;
  const power = whole(form.power);
  const toughness = whole(form.toughness);
  if (power === null || toughness === null) return null;
  return { ...spec, power, toughness };
}

/** "Human Soldier 1/1", "Treasure". */
export function tokenTitle(spec: TokenSpec): string {
  return spec.power !== undefined ? `${spec.name} ${spec.power}/${spec.toughness ?? 0}` : spec.name;
}

/**
 * What tells two tokens of the same name apart in a chip: its keywords, and
 * the card type when it is not a creature ("Artefato").
 */
export function tokenDetail(spec: TokenSpec): string {
  const bits = spec.keywords.map((k) => KEYWORD_LABEL[k.toLowerCase()] ?? k.toLowerCase());
  if (!spec.types.includes('Creature')) {
    const kind = TOKEN_KINDS.find((k) => KIND_TYPES[k].join() === spec.types.join());
    bits.unshift(kind ? KIND_LABEL[kind] : spec.types.join(' '));
  }
  return bits.join(', ');
}
