/**
 * Effect algebra. Everything here is plain data (JSON-serializable, no closures)
 * so that (a) the engine interprets it, (b) bots can inspect it ("does this
 * kill my board?"), and (c) a Forge → JSON transpiler can target it later.
 *
 * Own design, deliberately small. It is sized by the ~200–300 cards that bot
 * decks and Horde decks need, not by "all of Magic". Grow it card by card.
 */
import { MANA_TYPES, parseManaCost, type CardType, type ManaType, type TokenSpec } from './cards';
import type { ModifierFlag, Zone } from './state';
import type { Assist } from './assists';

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
  /** power at most this; checked both when choosing and when resolving targets */
  maxPower?: number;
  /** currently attacking (combat) */
  attacking?: boolean;
  /** has at least one Equipment attached (ADR-031) */
  equipped?: boolean;
  /** mana value at most this (ADR-035) */
  maxManaValue?: number;
  /** mana value at most the number of cards in your graveyard matching this — fathomless descent; checked when choosing and when resolving targets */
  maxManaValueGraveyardCount?: Selector;
  /** only the ability's own source ("This creature can't block.") (ADR-035) */
  isSelf?: boolean;
  /** matches only if the object has NONE of these types — "noncreature artifact" (ADR-035) */
  notTypes?: CardType[];
  /** matches if the object has ANY of these colors (ADR-035) */
  colors?: string[];
  /** the permanent this ability's source is attached to — "equipped creature" / "enchanted creature" (ADR-031) */
  hostOfSelf?: boolean;
  // --- ADR-036 ------------------------------------------------------------
  /** a commander (CR 903.3) — "commander creatures you control" */
  commander?: boolean;
  /** modified (CR 700.9): has counters, or an Equipment/Aura its controller controls attached */
  modified?: boolean;
  // --- ADR-039 ------------------------------------------------------------
  /** mana value at least this */
  minManaValue?: number;
  /** matches only if the object has NONE of these supertypes — "nonlegendary" */
  notSupertypes?: string[];
  /** entered the battlefield this turn */
  enteredThisTurn?: boolean;
  /** matches if the card's characteristics match ANY of these — "a Human or artifact card" */
  anyOf?: Selector[];
  // --- ADR-040 ------------------------------------------------------------
  /** matches only if the object has NONE of these colors — "nonblack" */
  notColors?: string[];
  /** attacking a player, not a planeswalker — "whenever you attack a player" */
  attackingPlayer?: boolean;
  /** attacking one of your opponents or a planeswalker they control */
  attackingOpponent?: boolean;
  /** owned by you, whoever controls it — "your commander" is the one from your deck (CR 903.3) */
  ownedBy?: 'you';
  /** power greater than the source's (its last known power once it has left) — "with greater power"; checked when choosing and when resolving targets */
  greaterPowerThanSelf?: boolean;
}

/**
 * `'subjectPlayer'` is the player a trigger is about ("that player": the one
 * dealt combat damage). `{ seat }` is a concrete seat — the interpreter uses it
 * to expand "each opponent" into one decision per player (ADR-030).
 */
export type PlayerRef =
  | 'controller'
  | 'opponents'
  | 'each'
  | 'subjectPlayer'
  /** each opponent other than the trigger's player — "each other opponent" (ADR-036) */
  | 'otherOpponents'
  | { target: number }
  | { seat: number }
  | { controllerOf: number };
/**
 * `'subject'` is the object a trigger is about (the creature that entered,
 * attacked or dealt damage; the spell that was cast). `'chosen'` is what the
 * last decision in this resolution picked (the land a search found, the
 * creature sacrificed). `{ inZone }` is every card in a player's zone ("exile
 * target player's graveyard") (ADR-030).
 */
export type ObjectRef =
  | 'self'
  | 'subject'
  | 'chosen'
  | { target: number }
  | { each: Selector }
  | { inZone: 'graveyard' | 'exile' | 'hand' | 'library'; of: PlayerRef; filter?: Selector }
  /** these exact objects — written by the interpreter when it expands an effect, never by a card (ADR-039) */
  | { ids: number[] };
/** For effects that accept "any target" (creature or player). */
export type AnyRef = 'self' | 'controller' | 'opponents' | 'each' | 'subjectPlayer' | 'otherOpponents' | { target: number } | { each: Selector };

/**
 * `'x'` is the value chosen for X when this spell/ability was put on the
 * stack (CR 601.2b/107.3), read from `Env.x` at resolution — 0 for anything
 * whose cost had no `{X}` (ADR-025). `'opponents'` is how many opponents are
 * still in the game (CR 800.4a: a player who left is no longer one) — Luxury
 * Suite's "two or more opponents" (ADR-028).
 */
export type Amount =
  | number
  | { count: Selector }
  | 'x'
  | 'opponents'
  /** the current power of an object (last known power if it left) — "damage equal to its power" (ADR-030) */
  | { powerOf: ObjectRef }
  | { countersOn: ObjectRef; counter: string }
  /** how many objects the last decision picked ("draw that many") */
  | 'chosenCount'
  /** how many times this ability of this permanent has resolved this turn, this time included (ADR-032) */
  | 'resolvedThisTurn'
  // --- ADR-035 ------------------------------------------------------------
  /** mana value of an object, read before it moves ("lose life equal to its mana value") */
  | { manaValueOf: ObjectRef }
  /** devotion: mana symbols of these colors among the mana costs of permanents you control */
  | { devotion: string[] }
  /** how many card types among cards in your graveyard (delirium) */
  | 'cardTypesInGraveyard'
  /** how many of this player counter you have (experience, energy) */
  | { playerCounter: string }
  /** one amount times another ("gain life equal to the life lost this way" across opponents) */
  | { product: [Amount, Amount] }
  // --- ADR-036 ------------------------------------------------------------
  /** the number the trigger's event carried: the combat damage dealt ("create that many Treasure tokens") */
  | 'eventAmount'
  /** life the controller gained this turn */
  | 'lifeGainedThisTurn'
  // --- ADR-039 ------------------------------------------------------------
  /** the most objects matching the selector any one opponent controls — "an opponent controls more lands than you" */
  | { mostAmongOpponents: Selector }
  // --- ADR-040 ------------------------------------------------------------
  /** the controller's life total */
  | 'life'
  /** the controller's starting life total ("at least 7 life more than your starting life total") */
  | 'startingLife'
  /** life the controller lost this turn (damage included, the table's hand adjustments not) */
  | 'lifeLostThisTurn'
  /** the current toughness of an object */
  | { toughnessOf: ObjectRef }
  /** one amount plus another */
  | { sum: [Amount, Amount] }
  /** permanents matching the selector that entered the battlefield this turn, those that already left included, as they entered */
  | { enteredThisTurn: Selector };

export type TargetSpec =
  | { kind: 'object'; selector: Selector; prompt?: string }
  | { kind: 'player'; who: 'any' | 'opponent'; prompt?: string }
  /** "any target": a creature or a player (planeswalkers/battles: M1). */
  | { kind: 'any'; prompt?: string }
  /** "target player or planeswalker" — Boros Charm's damage mode (ADR-042) */
  | { kind: 'playerOrPlaneswalker'; prompt?: string };

export type Condition =
  | { kind: 'compare'; left: Amount; op: '>=' | '<=' | '==' | '>' | '<'; right: Amount }
  | { kind: 'targetIs'; target: number; selector: Selector }
  | { kind: 'subjectIs'; selector: Selector }
  /** Battlefield subject: current subtype while present, last known subtype after leaving (CR 608.2h). */
  | { kind: 'subjectHasSubtype'; subtype: string }
  /** where the object came from before it entered the battlefield — the zone a spell was cast from, not the stack (ADR-030) */
  | { kind: 'enteredFrom'; what: 'self' | 'subject'; zone: Zone }
  /** `who: 'subjectPlayer'` asks about the trigger's player — "the monarch's end step" (ADR-039) */
  | { kind: 'isMonarch'; who?: 'subjectPlayer' }
  /** there is no monarch (ADR-039) */
  | { kind: 'noMonarch' }
  /** during your main phase — addendum (ADR-039) */
  | { kind: 'yourMainPhase' }
  | { kind: 'not'; condition: Condition }
  /** at least one of what the last decision picked matches (ADR-035: "if a land card was milled this way") */
  | { kind: 'chosenIs'; selector: Selector }
  /** "as long as an opponent has 10 or less life" */
  | { kind: 'opponentLifeAtMost'; life: number }
  // --- ADR-036 ------------------------------------------------------------
  /** "during your turn" */
  | { kind: 'yourTurn' }
  /** "if it's the first combat phase of the turn" */
  | { kind: 'firstCombat' };

export type SearchTo = 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'top';

export type Effect =
  | { op: 'dealDamage'; amount: Amount; to: AnyRef }
  | { op: 'destroy'; what: ObjectRef }
  | { op: 'exile'; what: ObjectRef }
  /** return to owner's hand */
  | { op: 'bounce'; what: ObjectRef }
  | { op: 'gainLife'; player: PlayerRef; amount: Amount }
  /** Mana produced by a resolving spell or nonmana triggered ability. */
  | { op: 'addMana'; player: PlayerRef; pip: ManaType; amount: Amount }
  | { op: 'loseLife'; player: PlayerRef; amount: Amount }
  | { op: 'draw'; player: PlayerRef; count: Amount }
  /**
   * `attacking: 'eachOpponent'`: `count` tokens per opponent, each tapped and attacking that player (ADR-039),
   * or a planeswalker that player controls, chosen by the controller as it enters (CR 508.4)
   */
  | { op: 'createToken'; player: PlayerRef; token: TokenSpec; count: Amount; attacking?: 'eachOpponent' }
  /** until end of turn; `flags` like `cantBlock`/`unblockable` ride along (ADR-030) */
  /** `scale` multiplies power and toughness by an amount: "-X/-X" is `power: -1, toughness: -1, scale: 'x'` (ADR-037) */
  | { op: 'pump'; what: ObjectRef; power: number; toughness: number; keywords?: string[]; flags?: ModifierFlag[]; scale?: Amount }
  | { op: 'addCounters'; what: ObjectRef; counter: string; count: Amount }
  | { op: 'tap'; what: ObjectRef }
  | { op: 'untap'; what: ObjectRef }
  | { op: 'sequence'; effects: Effect[] }
  | { op: 'conditional'; if: Condition; then: Effect; else?: Effect }
  // --- ADR-030 ------------------------------------------------------------
  /** a zone change that isn't destroy/exile/bounce: reanimate, regrowth, "put it on top" */
  | {
      op: 'move';
      what: ObjectRef;
      to: 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'library';
      position?: 'top' | 'bottom';
      tapped?: boolean;
      /** "return it to the battlefield transformed": it enters with its back face up (ADR-032) */
      transformed?: boolean;
    }
  /** the controller searches their own library for up to `count` cards matching `filter`, then shuffles */
  | {
      op: 'searchLibrary';
      filter: Selector;
      count: Amount;
      to: SearchTo;
      tapped?: boolean;
      /** whose library, and who searches it — "its controller may search their library" (ADR-036); default the controller */
      player?: PlayerRef;
      /** only the top N cards, and no shuffle after — `dig` expands into this (ADR-039) */
      fromTop?: number;
    }
  | { op: 'shuffle'; player: PlayerRef }
  | { op: 'mill'; player: PlayerRef; count: Amount }
  | { op: 'scry'; count: Amount }
  | { op: 'surveil'; count: Amount }
  /** each referenced player discards `count` cards of their choice (or at random) */
  | { op: 'discard'; player: PlayerRef; count: Amount; random?: boolean }
  /** each referenced player sacrifices `count` permanents matching `what`, chosen by that player (an edict) */
  /** `upTo`: the player may sacrifice fewer, none included — "you may sacrifice any number of" (ADR-037) */
  /** `whenYouDo`: if at least one permanent was sacrificed, the source gets a reflexive trigger whose targets are chosen only then (CR 603.12) */
  | { op: 'sacrifice'; player: PlayerRef; what: Selector; count: Amount; upTo?: boolean; whenYouDo?: { effect: Effect; targets?: TargetSpec[] } }
  /** Sacrifice this source if still controlled; only that action creates an untargeted reflexive trigger (CR 603.12). */
  | { op: 'sacrificeSelf'; whenYouDo: Effect }
  /** "you may [pay {G}]. If you do, …" — asked of the controller; offered only when `requires` holds and the mana can be paid */
  | { op: 'optional'; prompt: string; cost?: string; requires?: Condition; then: Effect; else?: Effect }
  | { op: 'designate'; designation: 'monarch' | 'initiative'; player: PlayerRef }
  /** attach `what` (an Equipment) to the first creature of `to` — equip, "attach it to" (ADR-031) */
  | { op: 'attach'; what: ObjectRef; to: ObjectRef }
  /** turn a double-faced permanent to its other face, in place — the same object (ADR-032) */
  | { op: 'transform'; what: ObjectRef }
  /** an emblem for the controller, whose triggered abilities work from the command zone (ADR-032) */
  | { op: 'createEmblem'; name: string; text: string; script: FaceScript }
  // --- ADR-035 ------------------------------------------------------------
  /** player counters: experience, energy, poison */
  | { op: 'addPlayerCounters'; player: PlayerRef; counter: string; count: Amount }
  /** a token copy of each referenced card (printed values, `overrides` on top) for the controller */
  | { op: 'copyToken'; what: ObjectRef; overrides?: Partial<Pick<TokenSpec, 'name' | 'power' | 'toughness' | 'colors' | 'types' | 'subtypes'>> }
  /**
   * The controller picks between `min` and `max` of the referenced objects
   * matching `filter` and moves them to `to` — "you may put a land card from
   * among them into your hand"
   */
  /** `to: 'stay'`: only picks — what follows reads them as `chosen` ("put a counter on an Army you control"); with no real choice it doesn't ask */
  | { op: 'choose'; from: ObjectRef; filter?: Selector; min: number; max: number; to: 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'library' | 'stay'; prompt: string }
  // --- ADR-036 ------------------------------------------------------------
  /** "there is an additional combat phase after this phase" */
  | { op: 'extraCombat' }
  /** exile the top `count` cards of each player's library face up; the controller may play them until `until` */
  /** `mayPlay: 'always'`: for as long as it remains exiled (ADR-041) */
  | { op: 'exileTop'; player: PlayerRef; count: Amount; mayPlay?: 'endOfTurn' | 'yourNextTurn' | 'always' }
  /** "You may play an additional land this turn." (ADR-041) */
  | { op: 'extraLandThisTurn'; count: number }
  // --- ADR-038 ------------------------------------------------------------
  // --- ADR-039 ------------------------------------------------------------
  /** counter each referenced spell on the stack */
  | { op: 'counterSpell'; what: ObjectRef }
  /** each referenced attacking creature attacks the planeswalker in `chosen` instead of its player — written by the interpreter, never by a card */
  | { op: 'attackChosen'; what: ObjectRef }
  /**
   * Look at the top `count` cards of your library, put up to `max` matching `filter` into `to`, and
   * the rest on the bottom — "look at the top six … put the rest on the bottom" (ADR-039)
   */
  | { op: 'dig'; count: number; filter: Selector; max: number; to: 'hand' | 'battlefield' | 'graveyard'; rest: 'bottom' | 'bottomRandom' | 'graveyard' }
  /** look at the top `count` cards of your library and put them back in any order (Sensei's Divining Top) */
  | { op: 'arrange'; count: Amount }
  /** the controller may play these cards (in exile or a graveyard) until `until` — "you may cast that card" */
  /** `anyColor`: mana may be spent as though it were mana of any color to cast it */
  | { op: 'grantPlay'; what: ObjectRef; until: 'endOfTurn' | 'yourNextTurn'; anyColor?: true };

export type Trigger =
  | { on: 'entersBattlefield'; which: 'self' | Selector }
  | { on: 'dies'; which: 'self' | Selector }
  /**
   * `self`: this creature attacks. A selector: each matching attacker triggers it once (subject = that attacker).
   * `oneOrMore`: once per declaration; with `perDefender`, once per player attacked (subjectPlayer = that player)
   */
  | { on: 'attacks'; which: 'self' | Selector | { oneOrMore: Selector; perDefender?: true } }
  | { on: 'beginningOfUpkeep' | 'beginningOfCombat' | 'endStep'; whose: 'you' | 'each' | 'opponents' }
  // --- ADR-030 ------------------------------------------------------------
  /**
   * a creature deals combat damage to a player (subject = the creature, subjectPlayer = the player,
   * eventAmount = the damage). `oneOrMore`: once per combat damage step (ADR-036)
   */
  | { on: 'dealsCombatDamage'; which: 'self' | Selector | { oneOrMore: Selector } }
  /** a spell is cast (subject = the spell on the stack) */
  | { on: 'castSpell'; which: Selector; by: 'you' | 'opponent' | 'any' }
  /** a permanent is sacrificed — matched against its last known characteristics */
  | { on: 'sacrificed'; which: Selector }
  /**
   * a card leaves a graveyard (subject = the card where it went). `oneOrMore`: once per event
   * ("one or more cards leave"), eventAmount = the greatest mana value among those cards
   */
  | { on: 'leavesGraveyard'; which: Selector; oneOrMore?: true }
  // --- ADR-038 ------------------------------------------------------------
  /** a permanent leaves the battlefield for any zone — matched against its last known characteristics */
  | { on: 'leavesBattlefield'; which: Selector }
  /** one or more cards are exiled from your library by one effect */
  | { on: 'exiledFromLibrary'; whose: 'you' }
  /** a card you own is put into exile from one of `from` (subject = the card in exile); `oneOrMore` as for leavesGraveyard */
  | { on: 'exiled'; from: Zone[]; whose: 'you'; oneOrMore?: true }
  /** you play a land (not put onto the battlefield by an effect), from `from` when given — "play a card from exile" */
  | { on: 'landPlayed'; whose: 'you'; from?: Zone }
  // --- ADR-040 ------------------------------------------------------------
  /** you gain life (eventAmount = how much) — once per life-gain event */
  | { on: 'lifeGained'; whose: 'you' }
  /** One positive batch, including counters on entry (CR 122.6). `by` is who puts them, not the permanent's controller. */
  | { on: 'countersAdded'; which: 'self' | Selector; counter: string; by: 'you' | 'opponent' | 'any' }
  // --- ADR-041 ------------------------------------------------------------
  /** a player draws their `nth` card this turn — "whenever you draw your second card each turn" (subjectPlayer = that player) */
  | { on: 'cardDrawn'; whose: 'you' | 'opponents' | 'each'; nth: number }
  /** a card matching `which` is put into a graveyard from anywhere (subject = the card there); `oneOrMore` as for leavesGraveyard */
  | { on: 'putIntoGraveyard'; which: Selector; oneOrMore?: true }
  /**
   * State trigger (CR 603.8): "when you control seven or more Thrulls". Checked with the SBAs; it
   * triggers again only once the last instance has left the stack.
   */
  | { on: 'state'; condition: Condition };

export interface Cost {
  mana?: string;
  tap?: boolean;
  sacrificeSelf?: boolean;
  /** sacrifice `count` other permanents matching `what` (chosen as the cost is paid, ADR-030) */
  sacrifice?: { what: Selector; count: number };
  /** pay life */
  life?: number;
  /** exile this permanent as the cost (ADR-035: Nyx Weaver) */
  exileSelf?: boolean;
  /** discard `count` cards (chosen as the cost is paid) */
  discard?: number;
  /**
   * tap `count` other untapped permanents you control matching `what` — Station, crew (ADR-041).
   * Summoning sickness doesn't matter (no {T} symbol). The resolving ability sees them as `chosen`.
   */
  tapOther?: { what: Selector; count: number };
  /**
   * a loyalty ability's cost: `+1`, `-2`, `0` (ADR-033). Implies "only as a
   * sorcery" and "only once each turn" for that permanent (CR 606.3).
   */
  loyalty?: number;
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

/** An ADDITIONAL cost (sacrifice/life/discard) paid on casting a spell. */
export type SpellCost = Pick<Cost, 'sacrifice' | 'life' | 'discard'>;

/** instants/sorceries: what happens on resolution. */
export interface SimpleSpellAbility {
  kind: 'spell';
  targets?: TargetSpec[];
  effect: Effect;
  cost?: SpellCost;
}

/**
 * One mode of a modal spell (ADR-042). `targets` are the mode's own: its
 * effect's `{ target: 0 }` is the first target OF THIS MODE — `composeModes`
 * shifts them when more than one mode is chosen. `label` is table text.
 */
export interface SpellMode {
  label: string;
  targets?: TargetSpec[];
  effect: Effect;
}

/**
 * "Choose one —" / "Choose two —" / "Choose one or more —" (CR 700.2): the
 * caster picks between `min` and `max` different modes as the spell is cast
 * (CR 601.2b), before X and targets. `maxIf` raises `max` while a condition
 * holds when it is cast — "If you control a commander as you cast this spell,
 * you may choose both instead" (ADR-042).
 */
export interface SpellModes {
  min: number;
  max: number;
  maxIf?: { condition: Condition; max: number };
  list: SpellMode[];
}

export interface ModalSpellAbility {
  kind: 'spell';
  modes: SpellModes;
  cost?: SpellCost;
}

export type Ability =
  /** a modal spell has no top-level `effect`/`targets`: code that reads them must narrow with `'modes' in` first (ADR-042) */
  | SimpleSpellAbility
  | ModalSpellAbility
  /**
   * `condition` is an intervening "if" (CR 603.4): checked when it triggers and again on resolution.
   * `zone: 'graveyard'` triggers from its owner's graveyard (Bloodghast). `oncePerTurn` (ADR-035).
   */
  /**
   * `condition` is an intervening "if" (CR 603.4): checked when it triggers and again on resolution.
   * `onlyIf` is part of the trigger event ("at the beginning of the monarch's end step"): checked only when it triggers.
   */
  | { kind: 'triggered'; trigger: Trigger; effect: Effect; targets?: TargetSpec[]; condition?: Condition; onlyIf?: Condition; zone?: 'graveyard'; oncePerTurn?: boolean }
  /**
   * goes on the stack like a spell; the source may already be gone by resolution (e.g. sacrificeSelf).
   * `timing: 'sorcery'` = "activate only as a sorcery"; `zone: 'graveyard'` = activated from the graveyard (Reassembling Skeleton)
   */
  | { kind: 'activated'; cost: Cost; targets?: TargetSpec[]; effect: Effect; timing?: 'sorcery'; zone?: 'graveyard'; requires?: Condition }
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
  /**
   * continuous P/T, keyword and subtype grants to matching permanents (no layer system; subtypes are added, never replaced).
   * `plus` adds +N/+N for a counted amount; `flags` like `cantBlock`; `condition` gates the whole static (ADR-035).
   */
  | {
      kind: 'static';
      applies: Selector;
      power?: number;
      toughness?: number;
      keywords?: string[];
      subtypes?: string[];
      plus?: Amount;
      /** `plus` adds to power only: "+1/+0 for each artifact you control" (ADR-038) */
      plusTo?: 'power';
      /** card types added: "It's an artifact creature at 8+" (ADR-041) */
      addTypes?: CardType[];
      flags?: ModifierFlag[];
      condition?: Condition;
    }
  /** "This enters with N +1/+1 counters on it" — applied as it enters, like `entersTapped` (ADR-035) */
  | { kind: 'entersWithCounters'; counter: string; count: Amount; applies?: Selector }
  /** "You may play an additional land on each of your turns." (ADR-035) */
  | { kind: 'extraLandDrop'; count: number; condition?: Condition }
  /** "You may play lands from the top of your library." (ADR-041) */
  | { kind: 'playLandsFromTop' }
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
  /** A narrow entry rule: opponents' permanents of these types enter tapped. */
  | { kind: 'opponentsEnterTapped'; types: CardType[] }
  /** "You have no maximum hand size." (Reliquary Tower) */
  | { kind: 'noMaxHandSize' }
  /**
   * "As long as this isn't on the battlefield, it's a 1/1 Insect creature in
   * addition to its other types." (Grist, the Hunger Tide — ADR-033)
   */
  | { kind: 'whileOffBattlefield'; types?: CardType[]; subtypes?: string[]; power?: number; toughness?: number };

export interface FaceScript {
  abilities: Ability[];
  /**
   * The card stays papelão for the engine — it resolves through
   * `resolveUnscripted`, bots never cast it — but carries `assists` and
   * `manualText` for the table (ADR-034).
   */
  manualOnly?: boolean;
  /** buttons for the parts of the text the table does by hand (ADR-034) */
  assists?: Assist[];
  /**
   * The face's printed starting loyalty, for a card whose imported definition
   * predates `CardFace.loyalty` (ADR-033). The face's own value wins.
   */
  loyalty?: number;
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
  // ADR-036
  'indestructible',
  'hexproof',
  'shroud',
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
    if (!ab.cost.tap || ab.cost.sacrifice || ab.cost.life || ab.cost.discard)
      problems.push('a mana ability costs {T}, optionally plus generic mana and sacrificing itself — nothing else');
    if (ab.cost.mana) {
      const debt = parseManaCost(ab.cost.mana);
      const colored = MANA_TYPES.some((t) => debt.pips[t] > 0);
      if (colored || debt.x > 0 || debt.unsupported.length) problems.push('a mana ability may only cost generic mana besides {T}');
      if (manaAbilities.length > 1) problems.push('a mana ability with a mana cost must be the only mana ability on its face');
      if (manaUnits(ab.produces).length <= debt.generic) problems.push('a mana ability must produce more mana than it costs');
    }
    if (ab.sideEffect && effectUsesTargets(ab.sideEffect)) problems.push('a mana ability side effect cannot use targets');
    // A mana ability is paid in the middle of paying something else: it can never stop to ask.
    if (ab.sideEffect && effectAsks(ab.sideEffect)) problems.push('a mana ability side effect cannot ask for a decision');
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

  for (const assist of script.assists ?? []) {
    if (!assist.label.trim()) problems.push('an assist needs a label');
    if (!assist.steps.length) problems.push(`assist "${assist.label}" does nothing`);
  }
  if (script.manualOnly && script.abilities.length) problems.push('a manualOnly script automates nothing: move its abilities out or drop manualOnly');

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

  for (const ab of script.abilities) {
    if (ab.kind === 'spell' && 'modes' in ab) problems.push(...modalSpellProblems(ab));
  }

  return problems;
}

/** A modal spell's shape (ADR-042): the decision it asks must always have an answer, and each mode's target refs stay inside that mode. */
function modalSpellProblems(ab: ModalSpellAbility): string[] {
  const problems: string[] = [];
  const { min, max, maxIf, list } = ab.modes;
  // JSON from a bundle isn't checked by the compiler: a modal spell's effect lives in its modes only.
  if ('effect' in ab || 'targets' in ab) problems.push('a modal spell keeps its effect and targets inside its modes');
  if (list.length < 2) problems.push('a modal spell needs at least two modes');
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max || max > list.length)
    problems.push(`modal spell must choose between 1 and ${list.length} modes with min <= max, got ${min}..${max}`);
  if (maxIf && (!Number.isInteger(maxIf.max) || maxIf.max <= max || maxIf.max > list.length))
    problems.push(`modal spell maxIf must raise max above ${max} and up to ${list.length}, got ${maxIf.max}`);
  const labels = list.map((m) => m.label.trim());
  if (labels.some((l) => !l)) problems.push('every mode needs a label');
  if (new Set(labels).size !== labels.length) problems.push('mode labels must be distinct');
  list.forEach((mode, i) => {
    const count = mode.targets?.length ?? 0;
    const used: number[] = [];
    mapTargetRefs(mode.effect, (t) => (used.push(t), t));
    if (used.some((t) => !Number.isInteger(t) || t < 0 || t >= count)) problems.push(`mode ${i} ("${mode.label}") refers to a target it doesn't have`);
  });
  return problems;
}

/** Keys whose value is ANOTHER script — a token's, an emblem's — with target refs of its own. */
const OWN_SCRIPT_KEYS = new Set(['token', 'script']);

/**
 * Rewrites every target index in an effect tree through `f`: `{ target: i }`
 * object/player/any refs (Amounts and conditions included — `targetIs` has the
 * same key) and `{ controllerOf: i }`. Nested token and emblem scripts are left
 * alone. Generic over the JSON on purpose: an op added later with the standard
 * refs is covered without touching this (ADR-042).
 */
export function mapTargetRefs<T>(node: T, f: (i: number) => number): T {
  if (Array.isArray(node)) return node.map((n) => mapTargetRefs(n, f)) as T;
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if ((k === 'target' || k === 'controllerOf') && typeof v === 'number') out[k] = f(v);
    else if (OWN_SCRIPT_KEYS.has(k)) out[k] = v;
    else out[k] = mapTargetRefs(v, f);
  }
  return out as T;
}

/**
 * The spell a modal spell becomes once `chosen` (ascending, validated) is
 * announced: the chosen modes' targets one after another, and their effects in
 * printed order (CR 700.2) with each mode's target indices shifted past the
 * modes before it. A single mode stays its bare effect. One resolution has one
 * `env.targets`, so the modes are composed rather than resolved apart (ADR-042).
 */
export function composeModes(modes: SpellModes, chosen: readonly number[]): { targets: TargetSpec[]; effect: Effect; labels: string[] } {
  const targets: TargetSpec[] = [];
  const effects: Effect[] = [];
  const labels: string[] = [];
  for (const i of chosen) {
    const mode = modes.list[i];
    if (!mode) throw new Error(`no mode ${i}`);
    const offset = targets.length;
    effects.push(offset ? mapTargetRefs(mode.effect, (t) => t + offset) : mode.effect);
    targets.push(...(mode.targets ?? []));
    labels.push(mode.label);
  }
  return { targets, effect: effects.length === 1 ? effects[0]! : { op: 'sequence', effects }, labels };
}

const ASKING_OPS = new Set<Effect['op']>(['searchLibrary', 'scry', 'surveil', 'arrange', 'discard', 'sacrifice', 'optional', 'choose', 'dig']);

/** Does this effect (or anything inside it) stop resolution for a decision? (ADR-030) */
export function effectAsks(e: Effect): boolean {
  if (e.op === 'sequence') return e.effects.some(effectAsks);
  if (e.op === 'conditional') return effectAsks(e.then) || (!!e.else && effectAsks(e.else));
  return ASKING_OPS.has(e.op);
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
    case 'addMana':
      return `add ${amountStr(e.amount)} {${e.pip}}`;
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
    case 'move':
      return `put into ${e.to}`;
    case 'searchLibrary':
      return e.count === 1 ? 'search the library for a card' : `search the library for up to ${amountStr(e.count)} cards`;
    case 'shuffle':
      return 'shuffle';
    case 'mill':
      return `mill ${amountStr(e.count)}`;
    case 'scry':
      return `scry ${amountStr(e.count)}`;
    case 'surveil':
      return `surveil ${amountStr(e.count)}`;
    case 'discard':
      return `discard ${amountStr(e.count)}`;
    case 'sacrifice':
      return `sacrifice ${e.upTo ? 'up to ' : ''}${amountStr(e.count)}${e.whenYouDo ? `; when you do, ${describeEffect(e.whenYouDo.effect)}` : ''}`;
    case 'sacrificeSelf':
      return `sacrifice this; when you do, ${describeEffect(e.whenYouDo)}`;
    case 'optional':
      return `you may: ${describeEffect(e.then)}`;
    case 'designate':
      return e.designation === 'monarch' ? 'become the monarch' : 'take the initiative';
    case 'attach':
      return 'attach';
    case 'transform':
      return 'transform';
    case 'createEmblem':
      return `get the emblem ${e.name}`;
    case 'addPlayerCounters':
      return `get ${amountStr(e.count)} ${e.counter}`;
    case 'copyToken':
      return 'create a token copy';
    case 'choose':
      return e.prompt;
    case 'extraCombat':
      return 'an additional combat phase';
    case 'exileTop':
      return `exile the top ${amountStr(e.count)} card(s)`;
    case 'extraLandThisTurn':
      return 'play an additional land this turn';
    case 'arrange':
      return `look at the top ${amountStr(e.count)} and put them back in any order`;
    case 'counterSpell':
      return 'counter';
    case 'attackChosen':
      return 'attack that planeswalker';
    case 'dig':
      return `look at the top ${e.count} cards`;
    case 'grantPlay':
      return 'you may play it';
  }
}

function amountStr(a: Amount): string {
  if (typeof a === 'number') return String(a);
  if (a === 'opponents') return 'one per opponent';
  if (a === 'x') return 'X';
  if (a === 'chosenCount') return 'that many';
  if (a === 'resolvedThisTurn') return 'the times this resolved this turn';
  if (a === 'cardTypesInGraveyard') return 'the card types in your graveyard';
  if (a === 'eventAmount') return 'that much';
  if (a === 'life') return 'your life total';
  if (a === 'startingLife') return 'your starting life total';
  if (a === 'lifeLostThisTurn') return 'the life you lost this turn';
  if (a === 'lifeGainedThisTurn') return 'the life you gained this turn';
  if ('mostAmongOpponents' in a) return 'the most an opponent controls';
  if ('toughnessOf' in a) return 'its toughness';
  if ('enteredThisTurn' in a) return 'the permanents that entered this turn';
  if ('sum' in a) return `${amountStr(a.sum[0])} + ${amountStr(a.sum[1])}`;
  if ('powerOf' in a) return 'its power';
  if ('countersOn' in a) return `its ${a.counter} counters`;
  if ('manaValueOf' in a) return 'its mana value';
  if ('devotion' in a) return 'your devotion';
  if ('playerCounter' in a) return `your ${a.playerCounter} counters`;
  if ('product' in a) return `${amountStr(a.product[0])} × ${amountStr(a.product[1])}`;
  return 'a number of';
}
function sign(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}
