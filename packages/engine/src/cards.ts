import type { OracleId } from './ids';
import type { FaceScript } from './effects';

export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: readonly Color[] = ['W', 'U', 'B', 'R', 'G'];

/**
 * A mana the engine can produce and pay with: the five colors plus colorless
 * `{C}` (ADR-022). Colorless is NOT a color — it is a mana type of its own, so
 * a `{C}` pip is unpayable by colored mana while generic takes anything.
 */
export type ManaType = Color | 'C';
export const MANA_TYPES: readonly ManaType[] = ['W', 'U', 'B', 'R', 'G', 'C'];

export type CardType =
  | 'Creature'
  | 'Land'
  | 'Instant'
  | 'Sorcery'
  | 'Artifact'
  | 'Enchantment'
  | 'Planeswalker'
  | 'Battle'
  | 'Kindred';

export type Supertype = 'Legendary' | 'Basic' | 'Snow' | 'World';

/** Scryfall layouts we distinguish. Multi-face cards exist in the model even though M0 scripts are single-face. */
export type Layout = 'normal' | 'transform' | 'modal_dfc' | 'split' | 'adventure' | 'flip' | 'meld' | 'other';

export interface CardFace {
  name: string;
  /** e.g. "{1}{R}{R}". Absent for lands. */
  manaCost?: string;
  typeLine: string;
  supertypes: Supertype[];
  types: CardType[];
  subtypes: string[];
  colors: Color[];
  power?: number;
  toughness?: number;
  /** lowercase keywords: 'flying', 'deathtouch', ... (from Scryfall `keywords`). */
  keywords: string[];
  oracleText: string;
  /** Absent = unscripted ("papelão"): the engine tracks the card but never resolves its text. */
  script?: FaceScript;
}

export interface CardDefinition {
  oracleId: OracleId;
  name: string;
  layout: Layout;
  /** index 0 = front face. */
  faces: CardFace[];
  colorIdentity: Color[];
}

/** Inline token definition used by `createToken` effects and manual token creation. */
export interface TokenSpec {
  name: string;
  colors: Color[];
  types: CardType[];
  subtypes: string[];
  power?: number;
  toughness?: number;
  keywords: string[];
  script?: FaceScript;
}

export interface ManaCost {
  generic: number;
  /** one entry per mana type, `{C}` included — `pips.C` is payable only by colorless mana (ADR-022) */
  pips: Record<ManaType, number>;
  /** Symbols the engine cannot pay automatically (X, hybrid, phyrexian, snow). Card must be cast manually. */
  unsupported: string[];
}

export function parseManaCost(s: string | undefined): ManaCost {
  const cost: ManaCost = { generic: 0, pips: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, unsupported: [] };
  if (!s) return cost;
  const re = /\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const sym = m[1] as string;
    if (/^\d+$/.test(sym)) cost.generic += Number(sym);
    else if ((MANA_TYPES as readonly string[]).includes(sym)) cost.pips[sym as ManaType]++;
    else cost.unsupported.push(sym);
  }
  return cost;
}

export function manaValue(c: ManaCost): number {
  return c.generic + MANA_TYPES.reduce((acc, t) => acc + c.pips[t], 0);
}

/** Renders a `ManaCost` back to `{2}{C}{G}` form — the inverse of `parseManaCost`. */
export function formatManaCost(c: ManaCost): string {
  const parts: string[] = [];
  if (c.generic > 0) parts.push(`{${c.generic}}`);
  for (let i = 0; i < c.pips.C; i++) parts.push('{C}');
  for (const col of COLORS) for (let i = 0; i < c.pips[col]; i++) parts.push(`{${col}}`);
  for (const u of c.unsupported) parts.push(`{${u}}`);
  return parts.join('');
}

export function isScripted(def: CardDefinition): boolean {
  return !!def.faces[0]?.script;
}

/**
 * The intrinsic mana ability a basic land type carries (CR 305.6). A land with
 * no basic type — Command Tower, Wastes — produces mana only through a
 * scripted `kind: 'mana'` ability, which `manaSources` reads too (ADR-022).
 */
export const BASIC_TYPE_COLOR: Record<string, Color> = {
  Plains: 'W',
  Island: 'U',
  Swamp: 'B',
  Mountain: 'R',
  Forest: 'G',
};

export function tokenOracleId(spec: TokenSpec): OracleId {
  const pt = spec.power !== undefined ? `-${spec.power}-${spec.toughness}` : '';
  return `token:${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${pt}`;
}

export function tokenToDefinition(spec: TokenSpec): CardDefinition {
  return {
    oracleId: tokenOracleId(spec),
    name: spec.name,
    layout: 'normal',
    colorIdentity: [...spec.colors],
    faces: [
      {
        name: spec.name,
        typeLine: `Token ${spec.types.join(' ')}${spec.subtypes.length ? ' — ' + spec.subtypes.join(' ') : ''}`,
        supertypes: [],
        types: [...spec.types],
        subtypes: [...spec.subtypes],
        colors: [...spec.colors],
        power: spec.power,
        toughness: spec.toughness,
        keywords: spec.keywords.map((k) => k.toLowerCase()),
        oracleText: '',
        script: spec.script ?? { abilities: [] },
      },
    ],
  };
}
