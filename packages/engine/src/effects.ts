/**
 * Effect algebra. Everything here is plain data (JSON-serializable, no closures)
 * so that (a) the engine interprets it, (b) bots can inspect it ("does this
 * kill my board?"), and (c) a Forge → JSON transpiler can target it later.
 *
 * Own design, deliberately small. It is sized by the ~200–300 cards that bot
 * decks and Horde decks need, not by "all of Magic". Grow it card by card.
 */
import type { CardType, Color, TokenSpec } from './cards';
import type { Zone } from './state';

/** Data-only object filter, evaluated by the engine relative to a seat ("you"). */
export interface Selector {
  /** default 'battlefield' */
  zone?: Zone;
  /** default 'any' */
  controller?: 'you' | 'opponent' | 'any';
  /** matches if the object has ANY of these types */
  types?: CardType[];
  /** matches if the object has ANY of these subtypes */
  subtypes?: string[];
  keyword?: string;
  tapped?: boolean;
  token?: boolean;
  excludeSelf?: boolean;
  minPower?: number;
}

export type PlayerRef = 'controller' | 'opponents' | 'each' | { target: number };
export type ObjectRef = 'self' | { target: number } | { each: Selector };
/** For effects that accept "any target" (creature or player). */
export type AnyRef = 'self' | 'controller' | 'opponents' | 'each' | { target: number } | { each: Selector };

export type Amount = number | { count: Selector };

export type TargetSpec =
  | { kind: 'object'; selector: Selector; prompt?: string }
  | { kind: 'player'; who: 'any' | 'opponent'; prompt?: string }
  /** "any target": a creature or a player (planeswalkers/battles: M1). */
  | { kind: 'any'; prompt?: string };

export type Condition =
  | { kind: 'compare'; left: Amount; op: '>=' | '<=' | '==' | '>' | '<'; right: Amount }
  | { kind: 'targetIs'; target: number; selector: Selector };

export type Effect =
  | { op: 'dealDamage'; amount: Amount; to: AnyRef }
  | { op: 'destroy'; what: ObjectRef }
  | { op: 'exile'; what: ObjectRef }
  /** return to owner's hand */
  | { op: 'bounce'; what: ObjectRef }
  | { op: 'gainLife'; player: PlayerRef; amount: Amount }
  | { op: 'loseLife'; player: PlayerRef; amount: Amount }
  | { op: 'draw'; player: PlayerRef; count: Amount }
  | { op: 'createToken'; player: PlayerRef; token: TokenSpec; count: Amount }
  /** until end of turn */
  | { op: 'pump'; what: ObjectRef; power: number; toughness: number; keywords?: string[] }
  | { op: 'addCounters'; what: ObjectRef; counter: string; count: Amount }
  | { op: 'tap'; what: ObjectRef }
  | { op: 'untap'; what: ObjectRef }
  | { op: 'sequence'; effects: Effect[] }
  | { op: 'conditional'; if: Condition; then: Effect; else?: Effect };

export type Trigger =
  | { on: 'entersBattlefield'; which: 'self' | Selector }
  | { on: 'dies'; which: 'self' | Selector }
  | { on: 'attacks'; which: 'self' }
  | { on: 'beginningOfUpkeep' | 'beginningOfCombat' | 'endStep'; whose: 'you' | 'each' };

export interface Cost {
  mana?: string;
  tap?: boolean;
  sacrificeSelf?: boolean;
}

export type Ability =
  /** instants/sorceries: what happens on resolution */
  | { kind: 'spell'; targets?: TargetSpec[]; effect: Effect }
  | { kind: 'triggered'; trigger: Trigger; effect: Effect; targets?: TargetSpec[] }
  /** goes on the stack like a spell; the source may already be gone by resolution (e.g. sacrificeSelf) */
  | { kind: 'activated'; cost: Cost; targets?: TargetSpec[]; effect: Effect }
  /**
   * A mana ability (CR 605): does NOT use the stack, can't be responded to, and
   * is never a `priority` option — `autoPay`/`manaSources` tap it directly, the
   * same way a basic land is tapped. M0 restricts this to the common one-mana
   * dork shape (`{T}: Add {G}.`): `cost` must be exactly `{ tap: true }` and
   * `produces` exactly one color. Multi-mana rocks (Sol Ring) are M1+.
   */
  | { kind: 'mana'; cost: Cost; produces: Color[] }
  /** continuous P/T and keyword grants to matching permanents (no layer system in M0) */
  | { kind: 'static'; applies: Selector; power?: number; toughness?: number; keywords?: string[] };

export interface FaceScript {
  abilities: Ability[];
}

/** Keywords the M0 engine actually implements. Others are carried as data but have no rules effect yet. */
export const SUPPORTED_KEYWORDS = new Set([
  'flying',
  'reach',
  'deathtouch',
  'lifelink',
  'haste',
  'vigilance',
  'defender',
  'flash',
]);

/** Returns a list of reasons a script cannot run on the M0 engine. Empty = fine. */
export function validateScriptForM0(script: FaceScript): string[] {
  const problems: string[] = [];
  for (const ab of script.abilities) {
    if (ab.kind === 'triggered' && ab.targets && ab.targets.length > 0) problems.push('targeted triggers are M1');
    if (ab.kind === 'mana') {
      if (ab.cost.mana || ab.cost.sacrificeSelf || !ab.cost.tap) problems.push('mana abilities costing more than {T} are M1+');
      if (ab.produces.length !== 1) problems.push('mana abilities producing more than one mana per activation are M1+ (e.g. Sol Ring)');
    }
  }
  return problems;
}

export function describeEffect(e: Effect): string {
  switch (e.op) {
    case 'sequence':
      return e.effects.map(describeEffect).join('; ');
    case 'conditional':
      return `if … then ${describeEffect(e.then)}${e.else ? ` else ${describeEffect(e.else)}` : ''}`;
    case 'dealDamage':
      return `deal ${amountStr(e.amount)} damage`;
    case 'destroy':
      return 'destroy';
    case 'exile':
      return 'exile';
    case 'bounce':
      return 'return to hand';
    case 'gainLife':
      return `gain ${amountStr(e.amount)} life`;
    case 'loseLife':
      return `lose ${amountStr(e.amount)} life`;
    case 'draw':
      return `draw ${amountStr(e.count)}`;
    case 'createToken':
      return `create ${amountStr(e.count)} ${e.token.name} token(s)`;
    case 'pump':
      return `${sign(e.power)}/${sign(e.toughness)} until end of turn`;
    case 'addCounters':
      return `put ${amountStr(e.count)} ${e.counter} counter(s)`;
    case 'tap':
      return 'tap';
    case 'untap':
      return 'untap';
  }
}

function amountStr(a: Amount): string {
  return typeof a === 'number' ? String(a) : 'X';
}
function sign(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}
