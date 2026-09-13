/**
 * Effect algebra. Everything here is plain data (JSON-serializable, no closures)
 * so that (a) the engine interprets it, (b) bots can inspect it ("does this
 * kill my board?"), and (c) a Forge → JSON transpiler can target it later.
 *
 * Own design, deliberately small. It is sized by the ~200–300 cards that bot
 * decks and Horde decks need, not by "all of Magic". Grow it card by card.
 */
import { MANA_TYPES, parseManaCost, type CardType, type ManaType, type TokenSpec } from './cards';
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
  /** matches if the object has ANY of these supertypes ('Basic', 'Legendary', …) */
  supertypes?: string[];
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

/**
 * `'x'` is the value chosen for X when this spell/ability was put on the
 * stack (CR 601.2b/107.3), read from `Env.x` at resolution — 0 for anything
 * whose cost had no `{X}` (ADR-025). `'opponents'` is how many opponents are
 * still in the game (CR 800.4a: a player who left is no longer one) — Luxury
 * Suite's "two or more opponents" (ADR-028).
 */
export type Amount = number | { count: Selector } | 'x' | 'opponents';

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

/**
 * Where a mana ability's color OPTIONS come from, when they are not a fixed
 * list (ADR-024). `commanderIdentity` is the union of colorIdentity across
 * every commander the controlling seat has (Command Tower, Arcane Signet);
 * `lands` is the union of colors that some OTHER set of permanents could
 * themselves produce — the controller's own other lands for Reflecting Pool,
 * every opponent's lands for Fellwar Stone/Exotic Orchard. Resolving either
 * one needs `GameState` and a seat, which this file does not have — that
 * happens in `options.ts`, next to `tapYield`; this file only validates shape.
 */
export type ComputedManaTypes = { kind: 'commanderIdentity' } | { kind: 'lands'; controller: 'self' | 'opponents' };

/**
 * One clause of a mana ability's yield: `amount` mana, each of which may be any
 * single entry of `types`. Quantity and type options are separate axes on
 * purpose (ADR-022) — `[{ amount: 2, types: ['C'] }]` is Sol Ring's
 * `Add {C}{C}`, while `[{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }]` is
 * Command Tower's "one mana of any color". Reading a single list as both at
 * once is what the old `produces: Color[]` could not do. `types` may also be
 * computed from state instead of fixed (ADR-024) — see `ComputedManaTypes`.
 */
export interface ManaYield {
  amount: number;
  types: ManaType[] | ComputedManaTypes;
}

/**
 * Expands `produces` into one entry per mana, quantity only — each entry is
 * that yield's `types` untouched, static list or computed source alike.
 * Resolving a computed entry into concrete `ManaType[]` happens in
 * `options.ts`, which has the `state`/seat this file does not (ADR-024).
 */
export function manaUnits(produces: ManaYield[]): (ManaType[] | ComputedManaTypes)[] {
  const units: (ManaType[] | ComputedManaTypes)[] = [];
  for (const y of produces) for (let i = 0; i < y.amount; i++) units.push(y.types);
  return units;
}

export type Ability =
  /** instants/sorceries: what happens on resolution */
  | { kind: 'spell'; targets?: TargetSpec[]; effect: Effect }
  | { kind: 'triggered'; trigger: Trigger; effect: Effect; targets?: TargetSpec[] }
  /** goes on the stack like a spell; the source may already be gone by resolution (e.g. sacrificeSelf) */
  | { kind: 'activated'; cost: Cost; targets?: TargetSpec[]; effect: Effect }
  /**
   * A mana ability (CR 605): does NOT use the stack, can't be responded to, and
   * is never a `priority` option — `manaSources`/`planPayment` tap it directly,
   * the same way a basic land is tapped. `cost` is `{ tap: true }`, optionally
   * with a GENERIC-only `mana` part (Mossfire Valley's `{1}, {T}: Add {R}{G}`):
   * that part is a debt the rest of the same payment covers, never a nested
   * payment (ADR-028). Sacrificing for mana is still out.
   *
   * `requires` is "Activate only if …" (Tainted Wood). `sideEffect` happens
   * whenever the ability is used, off the stack and without targets — the
   * painland's "This land deals 1 damage to you", Spire of Industry's
   * "Pay 1 life" (ADR-028). When the face has another mana ability without a
   * side effect, the payment only fires it if that mana was actually needed.
   */
  | { kind: 'mana'; cost: Cost; produces: ManaYield[]; requires?: Condition; sideEffect?: Effect }
  /** continuous P/T, keyword and subtype grants to matching permanents (no layer system; subtypes are added, never replaced) */
  | { kind: 'static'; applies: Selector; power?: number; toughness?: number; keywords?: string[]; subtypes?: string[] }
  /**
   * "This land enters tapped [unless …]" (ADR-028), applied as the object is
   * put onto the battlefield — a deliberately narrow exception to the negative
   * list's replacement effects (CR 614.1c). `unless` is checked against the
   * battlefield before the permanent arrives. `orPayLife` (shock lands) and
   * `orReveal` (a card from hand matching the selector: the snarls) enter
   * tapped and then ask the controller, through `kind: 'enterUntapped'`,
   * before anyone gets priority.
   */
  | { kind: 'entersTapped'; unless?: Condition; orPayLife?: number; orReveal?: Selector }
  /** "You have no maximum hand size." (Reliquary Tower) */
  | { kind: 'noMaxHandSize' };

export interface FaceScript {
  abilities: Ability[];
  /**
   * Clauses of the oracle text this script does NOT automate, in the table's
   * words — they stay with the players (ADR-028). A partial script is honest
   * only when what it leaves out is said out loud here and shown on the card.
   */
  manualText?: string[];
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
  'trample',
  'first strike',
  'double strike',
  'menace',
]);

/**
 * Reasons this script cannot run on the engine as it stands. Empty = fine.
 *
 * Called by `createGame` (so a bad script fails when the game is built, not
 * mid-turn) and by `pnpm cards:script` (so it fails in the installer instead,
 * before it reaches a game at all). Named for what it reports after the M0
 * negative list stopped being the boundary — it is the engine's own limits.
 */
export function unsupportedScriptFeatures(script: FaceScript): string[] {
  const problems: string[] = [];
  const manaAbilities = script.abilities.filter((a): a is Extract<Ability, { kind: 'mana' }> => a.kind === 'mana');

  for (const ab of manaAbilities) {
    if (ab.cost.sacrificeSelf || !ab.cost.tap) problems.push('a mana ability costing anything other than {T} (plus generic mana) is not supported');
    if (ab.cost.mana) {
      const debt = parseManaCost(ab.cost.mana);
      const colored = MANA_TYPES.some((t) => debt.pips[t] > 0);
      if (colored || debt.x > 0 || debt.unsupported.length) problems.push('a mana ability may only cost generic mana besides {T}');
      if (manaAbilities.length > 1) problems.push('a mana ability with a mana cost must be the only mana ability on its face');
      if (manaUnits(ab.produces).length <= debt.generic) problems.push('a mana ability must produce more mana than it costs');
    }
    if (ab.sideEffect && effectUsesTargets(ab.sideEffect)) problems.push('a mana ability side effect cannot use targets');
    if (!ab.produces.length) problems.push('a mana ability must produce at least one mana');
    for (const y of ab.produces) {
      if (!Number.isInteger(y.amount) || y.amount < 1) problems.push(`mana yield amount must be a positive integer, got ${y.amount}`);
      if (Array.isArray(y.types)) {
        // A static list is only ever empty by author mistake — a computed
        // source's emptiness is a fact about the game, not the script
        // (ADR-024), so that check lives at resolution time, not here.
        if (!y.types.length) problems.push('mana yield must list at least one mana type');
        for (const t of y.types) if (!(MANA_TYPES as readonly string[]).includes(t)) problems.push(`unknown mana type ${t}`);
      } else if (y.types.kind !== 'commanderIdentity' && !(y.types.kind === 'lands' && (y.types.controller === 'self' || y.types.controller === 'opponents'))) {
        problems.push(`unknown computed mana type source ${JSON.stringify(y.types)}`);
      }
    }
  }

  // Tapping for mana never asks WHICH mana ability to use (ADR-022): two of
  // them collapse into a choice of TYPE, which is only faithful while each one
  // makes a single mana.
  if (manaAbilities.length > 1 && manaAbilities.some((a) => manaUnits(a.produces).length !== 1))
    problems.push('more than one mana ability on a face is only supported while each produces exactly one mana');
  // Which side effect a tap fires is decided by elimination (was the mana
  // without a side effect enough?) — that only has one answer with one candidate.
  if (manaAbilities.filter((a) => a.sideEffect).length > 1) problems.push('at most one mana ability per face may have a side effect');

  const entry = script.abilities.filter((a) => a.kind === 'entersTapped');
  if (entry.length > 1) problems.push('at most one entersTapped ability per face');
  for (const ab of entry) {
    if (ab.kind !== 'entersTapped') continue;
    if (ab.orReveal && (ab.orReveal.zone ?? 'hand') !== 'hand') problems.push('entersTapped orReveal reveals a card from hand');
    if (ab.orPayLife !== undefined && (!Number.isInteger(ab.orPayLife) || ab.orPayLife < 1)) problems.push('entersTapped orPayLife must be a positive integer');
  }

  // An activated ability's mana cost goes through the same payment path a
  // spell does, so it is bound by the same symbols (ADR-025): {X} is
  // supported now, but hybrid/phyrexian/snow are not, and an ability the
  // engine can never offer should fail in the installer, not sit inert on
  // the battlefield.
  for (const ab of script.abilities) {
    if (ab.kind !== 'activated' || !ab.cost.mana) continue;
    for (const sym of parseManaCost(ab.cost.mana).unsupported) problems.push(`unsupported mana symbol {${sym}} in an activated ability cost`);
  }

  return problems;
}

/** `{ target: i }` refs and `targetIs` conditions both serialize a `"target"` key; nothing else does. */
function effectUsesTargets(e: Effect): boolean {
  return JSON.stringify(e).includes('"target"');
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
  if (typeof a === 'number') return String(a);
  if (a === 'opponents') return 'one per opponent';
  return 'X';
}
function sign(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}
