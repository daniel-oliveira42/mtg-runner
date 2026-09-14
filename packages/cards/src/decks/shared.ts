/**
 * Pieces reused across the friends' decks (F6): token specs and small script
 * builders. Nothing here is a card by itself.
 */
import {
  TREASURE_TOKEN,
  type Ability,
  type Amount,
  type CardType,
  type Color,
  type Effect,
  type FaceScript,
  type Selector,
  type SimpleSpellAbility,
  type SpellMode,
  type SpellModes,
  type TargetSpec,
  type TokenSpec,
} from '@mtg-runner/engine';

export { TREASURE_TOKEN };

export const token = (name: string, colors: Color[], pt: [number, number] | null, subtypes: string[], keywords: string[] = [], types: CardType[] = ['Creature']): TokenSpec => ({
  name,
  colors,
  types,
  subtypes,
  keywords,
  ...(pt ? { power: pt[0], toughness: pt[1] } : {}),
});

export const INSECT_BG = token('Insect', ['B', 'G'], [1, 1], ['Insect']);
export const INSECT_G = token('Insect', ['G'], [1, 1], ['Insect']);

/** "Blood": {1}, {T}, Discard a card, Sacrifice this token: Draw a card. */
export const BLOOD_TOKEN: TokenSpec = {
  name: 'Blood',
  colors: [],
  types: ['Artifact'],
  subtypes: ['Blood'],
  keywords: [],
  script: { abilities: [{ kind: 'activated', cost: { mana: '{1}', tap: true, discard: 1, sacrificeSelf: true }, effect: { op: 'draw', player: 'controller', count: 1 } }] },
};

export const s = (abilities: Ability[], extra: Omit<FaceScript, 'abilities'> = {}): FaceScript => ({ abilities, ...extra });

/** The card stays papelão; only the text the table does by hand, and its shortcuts (ADR-034). */
export const manual = (manualText: string[], assists: FaceScript['assists'] = []): FaceScript => ({
  abilities: [],
  manualOnly: true,
  manualText,
  ...(assists.length ? { assists } : {}),
});

export const etb = (effect: Effect, extra: Partial<Extract<Ability, { kind: 'triggered' }>> = {}): Ability => ({
  kind: 'triggered',
  trigger: { on: 'entersBattlefield', which: 'self' },
  effect,
  ...extra,
});

export const spell = (effect: Effect, extra: Partial<Omit<SimpleSpellAbility, 'kind' | 'effect'>> = {}): Ability => ({ kind: 'spell', effect, ...extra });

/** One mode of a modal spell: its table label, its effect, and the targets that effect's `{ target: i }` count from (ADR-042). */
export const mode = (label: string, effect: Effect, targets: TargetSpec[] = []): SpellMode => ({ label, effect, ...(targets.length ? { targets } : {}) });

/** "Choose one —" (min = max = 1), "Choose two —", "Choose one or more —" (ADR-042). */
export const modal = (min: number, max: number, list: SpellMode[], extra: Pick<SpellModes, 'maxIf'> = {}): Ability => ({
  kind: 'spell',
  modes: { min, max, list, ...(extra.maxIf ? { maxIf: extra.maxIf } : {}) },
});

export const you = (sel: Selector = {}): Selector => ({ controller: 'you', ...sel });
export const creatureCardsInYourGraveyard: Amount = { count: { zone: 'graveyard', controller: 'you', types: ['Creature'] } };
export const drain = (n: number): Effect => ({
  op: 'sequence',
  effects: [
    { op: 'loseLife', player: 'opponents', amount: n },
    { op: 'gainLife', player: 'controller', amount: n },
  ],
});
export const mill = (count: Amount): Effect => ({ op: 'mill', player: 'controller', count });
export const draw = (count: Amount): Effect => ({ op: 'draw', player: 'controller', count });
export const make = (spec: TokenSpec, count: Amount = 1): Effect => ({ op: 'createToken', player: 'controller', count, token: spec });

export const targetCreatureCardInYourGraveyard = (extra: Selector = {}) => ({ kind: 'object' as const, selector: { zone: 'graveyard' as const, controller: 'you' as const, types: ['Creature'] as CardType[], ...extra } });

/** "Equip {N}" — or "Equip legendary creature {N}" with `only` narrowing the creature. */
export const equip = (mana: string, only: Selector = {}): Ability => ({
  kind: 'activated',
  cost: { mana },
  timing: 'sorcery',
  targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'you', ...only }, prompt: 'equipar qual criatura?' }],
  effect: { op: 'attach', what: 'self', to: { target: 0 } },
});

/** "Equipped creature gets +P/+T [and has …]" */
export const equipped = (power: number, toughness: number, keywords: string[] = []): Ability => ({
  kind: 'static',
  applies: { hostOfSelf: true },
  ...(power ? { power } : {}),
  ...(toughness ? { toughness } : {}),
  ...(keywords.length ? { keywords } : {}),
});

/** "search your library for a [filter] card, put it into [to], then shuffle" */
export const tutor = (filter: Selector, to: 'hand' | 'battlefield' = 'hand', tapped = false): Effect => ({
  op: 'searchLibrary',
  filter,
  count: 1,
  to,
  ...(tapped ? { tapped: true } : {}),
});

export const BASIC_LAND: Selector = { types: ['Land'], supertypes: ['Basic'] };
