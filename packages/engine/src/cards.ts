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
  /** printed starting loyalty of a planeswalker face (ADR-033) */
  loyalty?: number;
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
  supertypes?: Supertype[];
  /** a copy of a real card: the art (and the token's identity) come from that card (ADR-029) */
  copyOf?: OracleId;
  /** a manual emblem played as a card on the table: type line "Emblem", no card types */
  emblem?: true;
  /** printed text, shown on the card; tokens from scripts leave it out */
  text?: string;
  /** an explicit art registry key (a deck emblem's), instead of the name/P/T key */
  artId?: OracleId;
}

export interface ManaCost {
  generic: number;
  /** one entry per mana type, `{C}` included — `pips.C` is payable only by colorless mana (ADR-022) */
  pips: Record<ManaType, number>;
  /**
   * How many `{X}` symbols the printed cost has (ADR-025). A cost with `x > 0`
   * is NOT payable as it stands — the caster picks a value (CR 601.2b/602.2b)
   * and `withX` folds it into `generic` before anything reaches the payment
   * path. `{X}{X}{R}` is `x: 2` — one choice, paid twice.
   */
  x: number;
  /** two-color hybrid pips, each payable by either color — `{B/G}` is `['B', 'G']` (ADR-035) */
  hybrid: ManaType[][];
  /** Symbols the engine cannot pay automatically (twobrid `{2/W}`, phyrexian, snow). Card must be cast manually. */
  unsupported: string[];
}

export function parseManaCost(s: string | undefined): ManaCost {
  const cost: ManaCost = { generic: 0, pips: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, x: 0, hybrid: [], unsupported: [] };
  if (!s) return cost;
  const re = /\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const sym = m[1] as string;
    if (/^\d+$/.test(sym)) cost.generic += Number(sym);
    else if (sym === 'X') cost.x++;
    else if ((MANA_TYPES as readonly string[]).includes(sym)) cost.pips[sym as ManaType]++;
    else if (/^[WUBRG]\/[WUBRG]$/.test(sym)) cost.hybrid.push(sym.split('/') as ManaType[]);
    else cost.unsupported.push(sym);
  }
  return cost;
}

/** CR 202.3b: X is 0 in every zone but the stack, so it never counts here. */
export function manaValue(c: ManaCost): number {
  return c.generic + MANA_TYPES.reduce((acc, t) => acc + c.pips[t], 0) + (c.hybrid?.length ?? 0);
}

/** Renders a `ManaCost` back to `{X}{2}{C}{G}` form — the inverse of `parseManaCost`. */
export function formatManaCost(c: ManaCost): string {
  const parts: string[] = [];
  for (let i = 0; i < c.x; i++) parts.push('{X}');
  if (c.generic > 0) parts.push(`{${c.generic}}`);
  for (let i = 0; i < c.pips.C; i++) parts.push('{C}');
  for (const col of COLORS) for (let i = 0; i < c.pips[col]; i++) parts.push(`{${col}}`);
  for (const h of c.hybrid ?? []) parts.push(`{${h.join('/')}}`);
  for (const u of c.unsupported) parts.push(`{${u}}`);
  return parts.join('');
}

/**
 * Folds a chosen X into the generic part (CR 601.2b/602.2b): every `{X}`
 * symbol is worth `x` generic. The result has `x: 0` — the only form
 * `paysCost`/`planPayment` accept. Pure, called at the same two points the
 * commander tax already mutates `cost.generic` — this is NOT a general
 * cost-modifier framework (CR 601.2e is on the negative list): the caster
 * picks X for their own spell/ability, nothing else touches this cost.
 */
export function withX(cost: ManaCost, x: number): ManaCost {
  if (!Number.isInteger(x) || x < 0) throw new Error(`X must be a non-negative integer, got ${x}`);
  return { generic: cost.generic + cost.x * x, pips: { ...cost.pips }, x: 0, hybrid: (cost.hybrid ?? []).map((h) => [...h]), unsupported: [...cost.unsupported] };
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

/**
 * A token's identity is its whole spec: two tokens share a definition only
 * when every copiable value matches, so a green and a black 1/1 Insect, or two
 * Treasures with different scripts, never borrow each other's colors or text.
 * The readable head names the token; keywords, supertypes and the script go in
 * as a short hash.
 */
export function tokenOracleId(spec: TokenSpec): OracleId {
  const shape = `${spec.types.join('-')}-${spec.subtypes.join('-')}-${[...spec.colors].sort().join('')}`.toLowerCase();
  const rest = {
    keywords: spec.keywords.map((k) => k.toLowerCase()).sort(),
    supertypes: [...(spec.supertypes ?? [])].sort(),
    script: spec.script ?? null,
    ...(spec.emblem ? { emblem: true } : {}),
    ...(spec.text ? { text: spec.text } : {}),
  };
  const extra = rest.keywords.length || rest.supertypes.length || rest.script || spec.emblem || spec.text ? `:${hashJson(rest)}` : '';
  const head = spec.copyOf
    ? `token:copy:${encodeURIComponent(spec.copyOf)}:${tokenSlug(spec)}`
    : spec.artId
      ? `token:~${encodeURIComponent(spec.artId)}:${tokenSlug(spec)}`
      : tokenArtId(spec);
  return `${head}:${shape}${extra}`;
}

/**
 * The key curated token art is filed under (ADR-053): name and P/T only, so
 * every color and text variant of a token shares one picture.
 */
export function tokenArtId(spec: TokenSpec): OracleId {
  return spec.artId ?? `token:${tokenSlug(spec)}`;
}

/** The art key of a plain token's oracle id (`tokenArtId`); null for a real card or a copy token. */
export function tokenArtIdOf(oracleId: OracleId): OracleId | null {
  if (!oracleId.startsWith('token:') || oracleId.startsWith('token:copy:')) return null;
  const head = oracleId.split(':')[1] ?? '';
  // `~` never appears in a slug: it marks an explicit, escaped art key (a deck emblem's).
  if (head.startsWith('~')) {
    try {
      return decodeURIComponent(head.slice(1));
    } catch {
      return null;
    }
  }
  return `token:${head}`;
}

function tokenSlug(spec: TokenSpec): string {
  const pt = spec.power !== undefined ? `-${spec.power}-${spec.toughness}` : '';
  return `${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${pt}`;
}

/** FNV-1a over JSON with sorted keys — stable across runs and key order, base 36. */
function hashJson(value: unknown): string {
  const text = JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The real card a copy token was made from, read back out of its oracle id — for its art. */
export function copiedOracleId(oracleId: OracleId): OracleId | null {
  if (!oracleId.startsWith('token:copy:')) return null;
  const parts = oracleId.slice('token:copy:'.length).split(':');
  // Old snapshots embedded token ids without escaping their colons. Strip
  // the copy's slug, shape and optional hash to recover the complete source.
  if (parts[0] === 'token' && parts.length >= 5) {
    const shape = parts.length - (parts.at(-1)!.includes('-') ? 1 : 2);
    return parts.slice(0, shape - 1).join(':');
  }
  try {
    return decodeURIComponent(parts[0]!);
  } catch {
    return null;
  }
}

/** A deck suggestion for a manually created emblem; art lives in the bundle registry. */
export interface EmblemSpec {
  name: string;
  text: string;
  artId?: OracleId;
}

function isTokenSpec(v: unknown): v is TokenSpec {
  return !!v && typeof v === 'object' && 'name' in v && 'colors' in v && 'types' in v && 'subtypes' in v;
}

/**
 * Every `TokenSpec` a card's script (or its `assists`, ADR-034) can create,
 * deduped by `tokenOracleId`. Copy tokens (`copyOf`, ADR-029) are excluded —
 * their art comes from the copied card, not from a curated token art entry.
 * Generic over the JSON tree on purpose, same shape as `mapTargetRefs`: a new
 * op that carries a `token` field is picked up without touching this.
 */
export function collectTokenSpecs(def: CardDefinition): TokenSpec[] {
  const found: TokenSpec[] = [];
  const seen = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'token' && isTokenSpec(v)) {
        if (!v.copyOf) {
          const id = tokenOracleId(v);
          if (!seen.has(id)) {
            seen.add(id);
            found.push(v);
          }
        }
        continue;
      }
      visit(v);
    }
  };
  for (const face of def.faces) if (face.script) visit(face.script);
  return found;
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
        typeLine: spec.emblem ? 'Emblem' : `Token ${spec.types.join(' ')}${spec.subtypes.length ? ' — ' + spec.subtypes.join(' ') : ''}`,
        supertypes: [...(spec.supertypes ?? [])],
        types: [...spec.types],
        subtypes: [...spec.subtypes],
        colors: [...spec.colors],
        power: spec.power,
        toughness: spec.toughness,
        keywords: spec.keywords.map((k) => k.toLowerCase()),
        oracleText: spec.text ?? '',
        script: spec.script ?? { abilities: [] },
      },
    ],
  };
}
