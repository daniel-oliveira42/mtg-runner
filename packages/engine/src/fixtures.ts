/**
 * Invented fixture cards for tests and dev mode. Real cards come from the
 * Scryfall import (packages/cards); scripts for real cards are M1+ work.
 */
import type { CardDefinition, CardFace, CardType, Color } from './cards';
import type { Ability, FaceScript } from './effects';
import type { DeckList } from './engine';
import type { GameState } from './state';
import type { ObjectId, Seat } from './ids';

function face(partial: Partial<CardFace> & { name: string; types: CardType[] }): CardFace {
  return {
    manaCost: partial.manaCost,
    typeLine: partial.typeLine ?? partial.types.join(' '),
    supertypes: partial.supertypes ?? [],
    types: partial.types,
    subtypes: partial.subtypes ?? [],
    colors: partial.colors ?? [],
    power: partial.power,
    toughness: partial.toughness,
    keywords: partial.keywords ?? [],
    oracleText: partial.oracleText ?? '',
    script: partial.script,
    name: partial.name,
    ...(partial.loyalty !== undefined ? { loyalty: partial.loyalty } : {}),
  };
}

function card(id: string, f: CardFace, colorIdentity: Color[] = []): CardDefinition {
  return { oracleId: id, name: f.name, layout: 'normal', faces: [f], colorIdentity };
}

const NO_ABILITIES: FaceScript = { abilities: [] };

const basic = (name: string, color: Color) =>
  card(name.toLowerCase(), face({ name, types: ['Land'], supertypes: ['Basic'], subtypes: [name], typeLine: `Basic Land — ${name}`, script: NO_ABILITIES }), [color]);

export const PLAINS = basic('Plains', 'W');
export const ISLAND = basic('Island', 'U');
export const SWAMP = basic('Swamp', 'B');
export const MOUNTAIN = basic('Mountain', 'R');
export const FOREST = basic('Forest', 'G');

export const TEST_BEAR = card(
  'test-bear',
  face({ name: 'Test Bear', manaCost: '{1}{G}', types: ['Creature'], subtypes: ['Bear'], colors: ['G'], power: 2, toughness: 2, script: NO_ABILITIES }),
  ['G'],
);

export const TEST_ANGEL = card(
  'test-angel',
  face({
    name: 'Test Angel',
    manaCost: '{3}{W}{W}',
    types: ['Creature'],
    subtypes: ['Angel'],
    colors: ['W'],
    power: 4,
    toughness: 4,
    keywords: ['flying', 'vigilance'],
    script: NO_ABILITIES,
  }),
  ['W'],
);

export const TEST_ASSASSIN = card(
  'test-assassin',
  face({ name: 'Test Assassin', manaCost: '{2}{B}', types: ['Creature'], subtypes: ['Assassin'], colors: ['B'], power: 1, toughness: 1, keywords: ['deathtouch'], script: NO_ABILITIES }),
  ['B'],
);

export const TEST_VAMPIRE = card(
  'test-vampire',
  face({ name: 'Test Vampire', manaCost: '{1}{B}{B}', types: ['Creature'], subtypes: ['Vampire'], colors: ['B'], power: 2, toughness: 2, keywords: ['lifelink'], script: NO_ABILITIES }),
  ['B'],
);

export const TEST_RAIDER = card(
  'test-raider',
  face({ name: 'Test Raider', manaCost: '{R}', types: ['Creature'], subtypes: ['Goblin'], colors: ['R'], power: 2, toughness: 1, keywords: ['haste'], script: NO_ABILITIES }),
  ['R'],
);

export const TEST_BOLT = card(
  'test-bolt',
  face({
    name: 'Test Bolt',
    manaCost: '{R}',
    types: ['Instant'],
    colors: ['R'],
    oracleText: 'Test Bolt deals 3 damage to any target.',
    script: { abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 3, to: { target: 0 } } }] },
  }),
  ['R'],
);

export const TEST_GROWTH = card(
  'test-growth',
  face({
    name: 'Test Growth',
    manaCost: '{G}',
    types: ['Instant'],
    colors: ['G'],
    oracleText: 'Target creature gets +3/+3 until end of turn.',
    script: {
      abilities: [
        {
          kind: 'spell',
          targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
          effect: { op: 'pump', what: { target: 0 }, power: 3, toughness: 3 },
        },
      ],
    },
  }),
  ['G'],
);

export const TEST_CLERIC = card(
  'test-cleric',
  face({
    name: 'Test Cleric',
    manaCost: '{1}{W}',
    types: ['Creature'],
    subtypes: ['Cleric'],
    colors: ['W'],
    power: 1,
    toughness: 1,
    oracleText: 'When Test Cleric enters, you gain 2 life.',
    script: {
      abilities: [{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'gainLife', player: 'controller', amount: 2 } }],
    },
  }),
  ['W'],
);

/** A targeted "dies" trigger (M1): exercises the pending 'targets' → triggerQueue → stack → fizzle path. */
export const TEST_AVENGER = card(
  'test-avenger',
  face({
    name: 'Test Avenger',
    manaCost: '{1}{R}',
    types: ['Creature'],
    subtypes: ['Goblin'],
    colors: ['R'],
    power: 1,
    toughness: 1,
    oracleText: 'When Test Avenger dies, it deals 2 damage to any target.',
    script: {
      abilities: [{ kind: 'triggered', trigger: { on: 'dies', which: 'self' }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 2, to: { target: 0 } } }],
    },
  }),
  ['R'],
);

/** A "dies" trigger targeting only creatures (not "any target"): exercises CR 603.3c — no legal target, never reaches the stack. */
export const TEST_TRAPPER = card(
  'test-trapper',
  face({
    name: 'Test Trapper',
    manaCost: '{1}{B}',
    types: ['Creature'],
    subtypes: ['Spider'],
    colors: ['B'],
    power: 1,
    toughness: 1,
    oracleText: 'When Test Trapper dies, destroy target creature.',
    script: {
      abilities: [
        {
          kind: 'triggered',
          trigger: { on: 'dies', which: 'self' },
          targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
          effect: { op: 'destroy', what: { target: 0 } },
        },
      ],
    },
  }),
  ['B'],
);

export const TEST_ANTHEM = card(
  'test-anthem',
  face({
    name: 'Test Anthem',
    manaCost: '{2}{W}',
    types: ['Enchantment'],
    colors: ['W'],
    oracleText: 'Creatures you control get +1/+1.',
    script: { abilities: [{ kind: 'static', applies: { types: ['Creature'], controller: 'you' }, power: 1, toughness: 1 }] },
  }),
  ['W'],
);

export const TEST_SWEEPER = card(
  'test-sweeper',
  face({
    name: 'Test Sweeper',
    manaCost: '{2}{W}{W}',
    types: ['Sorcery'],
    colors: ['W'],
    oracleText: 'Destroy all creatures.',
    script: { abilities: [{ kind: 'spell', effect: { op: 'destroy', what: { each: { types: ['Creature'] } } } }] },
  }),
  ['W'],
);

/**
 * Two triggered abilities on the same event (one with a target, one without):
 * exercises a `TriggerBatch` of size 2 for a single controller — the shape
 * `kind: 'order'` (ADR-018) needs, without requiring two separate permanents.
 */
export const TEST_ORACLE = card(
  'test-oracle',
  face({
    name: 'Test Oracle',
    manaCost: '{1}{W}',
    types: ['Creature'],
    subtypes: ['Human', 'Cleric'],
    colors: ['W'],
    power: 1,
    toughness: 1,
    oracleText: 'At the beginning of your upkeep, you gain 1 life. At the beginning of your upkeep, Test Oracle deals 1 damage to any target.',
    script: {
      abilities: [
        { kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect: { op: 'gainLife', player: 'controller', amount: 1 } },
        {
          kind: 'triggered',
          trigger: { on: 'beginningOfUpkeep', whose: 'you' },
          targets: [{ kind: 'any' }],
          effect: { op: 'dealDamage', amount: 1, to: { target: 0 } },
        },
      ],
    },
  }),
  ['W'],
);

export const TEST_ARCHER = card(
  'test-archer',
  face({ name: 'Test Archer', manaCost: '{2}{G}', types: ['Creature'], subtypes: ['Human', 'Archer'], colors: ['G'], power: 2, toughness: 3, keywords: ['reach'], script: NO_ABILITIES }),
  ['G'],
);

export const TEST_RHINO = card(
  'test-rhino',
  face({ name: 'Test Rhino', manaCost: '{3}{G}{G}', types: ['Creature'], subtypes: ['Rhino'], colors: ['G'], power: 4, toughness: 4, keywords: ['trample'], script: NO_ABILITIES }),
  ['G'],
);

export const TEST_DUELIST = card(
  'test-duelist',
  face({ name: 'Test Duelist', manaCost: '{1}{W}', types: ['Creature'], subtypes: ['Human', 'Soldier'], colors: ['W'], power: 2, toughness: 1, keywords: ['first strike'], script: NO_ABILITIES }),
  ['W'],
);

export const TEST_CHAMPION = card(
  'test-champion',
  face({ name: 'Test Champion', manaCost: '{2}{W}{W}', types: ['Creature'], subtypes: ['Human', 'Knight'], colors: ['W'], power: 2, toughness: 2, keywords: ['double strike'], script: NO_ABILITIES }),
  ['W'],
);

export const TEST_MARAUDER = card(
  'test-marauder',
  face({ name: 'Test Marauder', manaCost: '{2}{R}', types: ['Creature'], subtypes: ['Orc', 'Warrior'], colors: ['R'], power: 3, toughness: 2, keywords: ['menace'], script: NO_ABILITIES }),
  ['R'],
);

export const TEST_COMMANDER = card(
  'test-commander',
  face({
    name: 'Test Commander',
    manaCost: '{1}{R}{G}',
    types: ['Creature'],
    supertypes: ['Legendary'],
    subtypes: ['Warrior'],
    colors: ['R', 'G'],
    power: 3,
    toughness: 3,
    keywords: ['haste'],
    script: NO_ABILITIES,
  }),
  ['R', 'G'],
);

/** No script: the engine pays its mana and puts it on the stack, but the human resolves it on the table. */
export const UNSCRIPTED_WRATH = card(
  'unscripted-wrath',
  face({ name: 'Unscripted Wrath', manaCost: '{2}{W}{W}', types: ['Sorcery'], colors: ['W'], oracleText: 'Destroy all creatures. (no script)' }),
  ['W'],
);

/** No script, but a permanent: resolves onto the battlefield by type alone. */
export const UNSCRIPTED_GOLEM = card(
  'unscripted-golem',
  face({ name: 'Unscripted Golem', manaCost: '{3}', types: ['Artifact', 'Creature'], subtypes: ['Golem'], power: 3, toughness: 3, oracleText: '(no script)' }),
  [],
);

/** Instant with no script — the cardboard Counterspell stand-in (ADR-027). */
export const UNSCRIPTED_COUNTER = card(
  'unscripted-counter',
  face({ name: 'Unscripted Counter', manaCost: '{U}', types: ['Instant'], colors: ['U'], oracleText: 'Counter target spell. (no script)' }),
  ['U'],
);

// --- Activated abilities (M1) --------------------------------------------

/** A one-mana dork: {T}: Add {G}. Mana abilities never use the stack (CR 605.3a); autoPay taps it directly. */
export const TEST_DORK = card(
  'test-dork',
  face({
    name: 'Test Dork',
    manaCost: '{G}',
    types: ['Creature'],
    subtypes: ['Elf', 'Druid'],
    colors: ['G'],
    power: 1,
    toughness: 1,
    oracleText: '{T}: Add {G}.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['G'] }] }] },
  }),
  ['G'],
);

/** {T}, no mana: a targeted activated ability, so it exercises the pending 'targets' → stack → fizzle path. */
export const TEST_PINGER = card(
  'test-pinger',
  face({
    name: 'Test Pinger',
    manaCost: '{1}{R}',
    types: ['Creature'],
    subtypes: ['Goblin'],
    colors: ['R'],
    power: 1,
    toughness: 1,
    oracleText: '{T}: Test Pinger deals 1 damage to any target.',
    script: {
      abilities: [
        { kind: 'activated', cost: { tap: true }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } },
      ],
    },
  }),
  ['R'],
);

/** Sacrifice cost, no target: the source is gone by the time the ability resolves. */
export const TEST_RECLAIMER = card(
  'test-reclaimer',
  face({
    name: 'Test Reclaimer',
    manaCost: '{1}{B}',
    types: ['Creature'],
    subtypes: ['Cleric'],
    colors: ['B'],
    power: 1,
    toughness: 1,
    oracleText: 'Sacrifice Test Reclaimer: Draw a card.',
    script: { abilities: [{ kind: 'activated', cost: { sacrificeSelf: true }, effect: { op: 'draw', player: 'controller', count: 1 } }] },
  }),
  ['B'],
);

/** Tap + mana together, and an artifact (not a creature): summoning sickness never applies to it. */
export const TEST_TINKERER = card(
  'test-tinkerer',
  face({
    name: 'Test Tinkerer',
    manaCost: '{2}',
    types: ['Artifact'],
    oracleText: '{1}, {T}: Draw a card.',
    script: { abilities: [{ kind: 'activated', cost: { tap: true, mana: '{1}' }, effect: { op: 'draw', player: 'controller', count: 1 } }] },
  }),
  [],
);

/** A non-creature mana source: {T}: Add {R}. Never summoning sick — it isn't a creature. */
export const TEST_MANA_ROCK = card(
  'test-mana-rock',
  face({
    name: 'Test Mana Rock',
    manaCost: '{2}',
    types: ['Artifact'],
    oracleText: '{T}: Add {R}.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['R'] }] }] },
  }),
  [],
);

/** A mana dork that ALSO has an {N},{T}: activated ability — the shape ADR-015 fixes (it can't tap itself twice). */
export const TEST_CHANNELER = card(
  'test-channeler',
  face({
    name: 'Test Channeler',
    manaCost: '{G}',
    types: ['Creature'],
    subtypes: ['Elf', 'Shaman'],
    colors: ['G'],
    power: 1,
    toughness: 1,
    oracleText: '{T}: Add {G}.\n{1}, {T}: Draw a card.',
    script: {
      abilities: [
        { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['G'] }] },
        { kind: 'activated', cost: { tap: true, mana: '{1}' }, effect: { op: 'draw', player: 'controller', count: 1 } },
      ],
    },
  }),
  ['G'],
);

// --- Real-deck mana shapes (ADR-022) ------------------------------------

/** Two colorless mana off one tap — the Sol Ring shape, which quantity-vs-colors could not express before. */
export const TEST_OBELISK = card(
  'test-obelisk',
  face({
    name: 'Test Obelisk',
    manaCost: '{1}',
    types: ['Artifact'],
    oracleText: '{T}: Add {C}{C}.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 2, types: ['C'] }] }] },
  }),
  [],
);

/** A land with no basic type: it produces only through its script, and the mana's color is picked at payment. */
export const TEST_NEXUS = card(
  'test-nexus',
  face({
    name: 'Test Nexus',
    types: ['Land'],
    typeLine: 'Land',
    oracleText: '{T}: Add one mana of any color.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }] }] },
  }),
  [],
);

/** The same "any color" yield on a creature body — summoning sickness and `confirmCreatures` still apply. */
export const TEST_PLUMAGE = card(
  'test-plumage',
  face({
    name: 'Test Plumage',
    manaCost: '{G}',
    types: ['Creature'],
    subtypes: ['Bird'],
    colors: ['G'],
    power: 0,
    toughness: 1,
    keywords: ['flying'],
    oracleText: '{T}: Add one mana of any color.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }] }] },
  }),
  ['G'],
);

/**
 * A basic land type AND a scripted mana ability: one tap is one mana either
 * way, so the two collapse into a single mana of either type (ADR-022).
 */
export const TEST_GROVE = card(
  'test-grove',
  face({
    name: 'Test Grove',
    types: ['Land'],
    subtypes: ['Forest'],
    typeLine: 'Land — Forest',
    oracleText: '{T}: Add {C}.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] }] },
  }),
  ['G'],
);

/** A `{C}` pip in the COST, which only colorless mana pays — the other half of `{C}` support. */
export const TEST_SENTINEL = card(
  'test-sentinel',
  face({
    name: 'Test Sentinel',
    manaCost: '{1}{C}',
    types: ['Artifact', 'Creature'],
    subtypes: ['Construct'],
    power: 2,
    toughness: 2,
    script: NO_ABILITIES,
  }),
  [],
);

// --- Computed mana sources (ADR-024) -------------------------------------

/** A land with no basic type; color options come from the controller's commander(s) — Command Tower/Arcane Signet's shape. */
export const TEST_COMMAND_TOWER = card(
  'test-command-tower',
  face({
    name: 'Test Command Tower',
    types: ['Land'],
    typeLine: 'Land',
    oracleText: "{T}: Add one mana of any color in your commander's color identity.",
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'commanderIdentity' } }] }] },
  }),
  [],
);

/** Reads what an OPPONENT's lands could produce, never its own controller's — Fellwar Stone/Exotic Orchard's shape. */
export const TEST_FELLWAR_STONE = card(
  'test-fellwar-stone',
  face({
    name: 'Test Fellwar Stone',
    manaCost: '{2}',
    types: ['Artifact'],
    oracleText: 'Add one mana of any color that a land an opponent controls could produce.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'lands', controller: 'opponents' } }] }] },
  }),
  [],
);

/** Reads its OWN controller's other lands; two copies must not reference each other — Reflecting Pool's shape. */
export const TEST_REFLECTING_POOL = card(
  'test-reflecting-pool',
  face({
    name: 'Test Reflecting Pool',
    types: ['Land'],
    typeLine: 'Land',
    oracleText: 'Add one mana of any type that a land you control could produce.',
    script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'lands', controller: 'self' } }] }] },
  }),
  [],
);

/** A legendary creature with an EMPTY color identity — the Kozilek shape that makes commander-identity sources resolve to zero options. */
export const TEST_COMMANDER_COLORLESS = card(
  'test-commander-colorless',
  face({
    name: 'Test Colorless Commander',
    manaCost: '{6}',
    types: ['Creature'],
    supertypes: ['Legendary'],
    subtypes: ['Eldrazi'],
    power: 8,
    toughness: 8,
    script: NO_ABILITIES,
  }),
  [],
);

/** {X}{R}: deals X damage to any target (ADR-025) — the plain X-cost spell. */
export const TEST_BLAZE = card(
  'test-blaze',
  face({
    name: 'Test Blaze',
    manaCost: '{X}{R}',
    types: ['Instant'],
    colors: ['R'],
    oracleText: 'Test Blaze deals X damage to any target.',
    script: { abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 'x', to: { target: 0 } } }] },
  }),
  ['R'],
);

/** {X}{B}{B}: draws X cards and loses X life — two effects reading the same X. */
export const TEST_PACT = card(
  'test-pact',
  face({
    name: 'Test Pact',
    manaCost: '{X}{B}{B}',
    types: ['Sorcery'],
    colors: ['B'],
    oracleText: 'Target player draws X cards and loses X life.',
    script: {
      abilities: [
        {
          kind: 'spell',
          targets: [{ kind: 'player', who: 'any' }],
          effect: {
            op: 'sequence',
            effects: [
              { op: 'draw', player: { target: 0 }, count: 'x' },
              { op: 'loseLife', player: { target: 0 }, amount: 'x' },
            ],
          },
        },
      ],
    },
  }),
  ['B'],
);

/** {X}{W}: creates X 1/1 tokens — exercises `createToken.count` reading X. */
export const TEST_WASTES_CALL = card(
  'test-wastes-call',
  face({
    name: 'Test Wastes Call',
    manaCost: '{X}{W}',
    types: ['Sorcery'],
    colors: ['W'],
    oracleText: 'Create X 1/1 white Warrior creature tokens.',
    script: {
      abilities: [
        {
          kind: 'spell',
          effect: {
            op: 'createToken',
            player: 'controller',
            count: 'x',
            token: { name: 'Test Warrior', colors: ['W'], types: ['Creature'], subtypes: ['Warrior'], power: 1, toughness: 1, keywords: [] },
          },
        },
      ],
    },
  }),
  ['W'],
);

/**
 * {X}{R}, {T}, Sacrifice: deals X damage to any target (ADR-025) — the sharpest
 * test of the set: `exclude` (can't tap itself for the mana part), X, and
 * sacrificeSelf all interact.
 */
export const TEST_CINDER = card(
  'test-cinder',
  face({
    name: 'Test Cinder',
    manaCost: '{3}{R}',
    types: ['Creature'],
    subtypes: ['Elemental'],
    colors: ['R'],
    power: 3,
    toughness: 3,
    oracleText: '{X}{R}, {T}, Sacrifice this creature: It deals X damage to any target.',
    script: {
      abilities: [
        {
          kind: 'activated',
          cost: { mana: '{X}{R}', tap: true, sacrificeSelf: true },
          targets: [{ kind: 'any' }],
          effect: { op: 'dealDamage', amount: 'x', to: { target: 0 } },
        },
      ],
    },
  }),
  ['R'],
);

/** {X}{X}{R}: two {X} symbols — each point of X costs two generic, not one. */
export const TEST_DOUBLE_X = card(
  'test-double-x',
  face({
    name: 'Test Double X',
    manaCost: '{X}{X}{R}',
    types: ['Instant'],
    colors: ['R'],
    oracleText: 'Test Double X deals X damage to any target.',
    script: { abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 'x', to: { target: 0 } } }] },
  }),
  ['R'],
);

/** A commander with {X} in its cost, to test the commander tax stacking with X. Vanilla body — only the cost matters here. */
export const TEST_COMMANDER_X = card(
  'test-commander-x',
  face({
    name: 'Test X Commander',
    manaCost: '{X}{G}',
    types: ['Creature'],
    supertypes: ['Legendary'],
    subtypes: ['Elemental'],
    colors: ['G'],
    power: 1,
    toughness: 1,
    script: NO_ABILITIES,
  }),
  ['G'],
);

// --- Lands of a real Commander deck (ADR-028) --------------------------------

const land = (id: string, name: string, script: FaceScript, extra: Partial<CardFace> = {}, identity: Color[] = []) =>
  card(id, face({ name, types: ['Land'], script, ...extra }), identity);

/** Painland: `{C}` for free, a color for 1 damage. */
export const TEST_PAINLAND = land('test-painland', 'Test Scorched Flats', {
  abilities: [
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] },
    {
      kind: 'mana',
      cost: { tap: true },
      produces: [{ amount: 1, types: ['R', 'W'] }],
      sideEffect: { op: 'dealDamage', amount: 1, to: 'controller' },
    },
  ],
});

/** Checkland: enters tapped unless you control a Mountain or a Plains. */
export const TEST_CHECKLAND = land('test-checkland', 'Test Ridge Keep', {
  abilities: [
    { kind: 'entersTapped', unless: { kind: 'compare', left: { count: { controller: 'you', subtypes: ['Mountain', 'Plains'] } }, op: '>=', right: 1 } },
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['R', 'W'] }] },
  ],
});

/** Battleland: has basic types, enters tapped unless you control two or more basic lands. */
export const TEST_BATTLELAND = land(
  'test-battleland',
  'Test Cinder Meadow',
  {
    abilities: [
      {
        kind: 'entersTapped',
        unless: { kind: 'compare', left: { count: { controller: 'you', types: ['Land'], supertypes: ['Basic'] } }, op: '>=', right: 2 },
      },
    ],
  },
  { subtypes: ['Mountain', 'Forest'] },
);

/** Slowland: enters tapped unless you control two or more other lands. */
export const TEST_SLOWLAND = land('test-slowland', 'Test Dusk Glade', {
  abilities: [
    { kind: 'entersTapped', unless: { kind: 'compare', left: { count: { controller: 'you', types: ['Land'] } }, op: '>=', right: 2 } },
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['B', 'G'] }] },
  ],
});

/** Enters tapped unless you have two or more opponents. */
export const TEST_CROWD_LAND = land('test-crowd-land', 'Test Crowded Stadium', {
  abilities: [
    { kind: 'entersTapped', unless: { kind: 'compare', left: 'opponents', op: '>=', right: 2 } },
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['B', 'R'] }] },
  ],
});

/** Shock land: basic types; pay 2 life or it enters tapped. */
export const TEST_SHOCKLAND = land('test-shockland', 'Test Steam Gate', { abilities: [{ kind: 'entersTapped', orPayLife: 2 }] }, { subtypes: ['Island', 'Mountain'] });

/** Snarl: reveal a Mountain or Forest card from hand or it enters tapped. */
export const TEST_SNARL = land('test-snarl', 'Test Bramble Snarl', {
  abilities: [
    { kind: 'entersTapped', orReveal: { subtypes: ['Mountain', 'Forest'] } },
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['R', 'G'] }] },
  ],
});

/** `{1}, {T}: Add {R}{G}.` — the generic-cost filter land. */
export const TEST_FILTER_LAND = land('test-filter-land', 'Test Mossy Vale', {
  abilities: [{ kind: 'mana', cost: { tap: true, mana: '{1}' }, produces: [{ amount: 1, types: ['R'] }, { amount: 1, types: ['G'] }] }],
});

/** `{T}: Add {C}.` / `{T}: Add {B} or {G}. Activate only if you control a Swamp.` */
export const TEST_TAINTED_LAND = land('test-tainted-land', 'Test Tainted Copse', {
  abilities: [
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] },
    {
      kind: 'mana',
      cost: { tap: true },
      produces: [{ amount: 1, types: ['B', 'G'] }],
      requires: { kind: 'compare', left: { count: { controller: 'you', subtypes: ['Swamp'] } }, op: '>=', right: 1 },
    },
  ],
});

export const TEST_TOWER = land('test-tower', 'Test Endless Tower', {
  abilities: [{ kind: 'noMaxHandSize' }, { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] }],
});

/** "Each land is a Swamp in addition to its other land types." */
export const TEST_SWAMPIFIER = land(
  'test-swampifier',
  'Test Tomb of Mire',
  { abilities: [{ kind: 'static', applies: { types: ['Land'] }, subtypes: ['Swamp'] }] },
  { supertypes: ['Legendary'] },
);

// --- Effect primitives (ADR-030) --------------------------------------------

const TREASURE_SPEC = {
  name: 'Treasure',
  colors: [] as Color[],
  types: ['Artifact'] as CardType[],
  subtypes: ['Treasure'],
  keywords: [],
  script: { abilities: [{ kind: 'mana' as const, cost: { tap: true, sacrificeSelf: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] as Color[] }] }] },
};

const spellCard = (id: string, name: string, manaCost: string, types: CardType[], colors: Color[], script: FaceScript) =>
  card(id, face({ name, manaCost, types, colors, script }), colors);

const creatureCard = (id: string, name: string, manaCost: string, colors: Color[], pt: [number, number], script: FaceScript, subtypes: string[] = []) =>
  card(id, face({ name, manaCost, types: ['Creature'], colors, power: pt[0], toughness: pt[1], subtypes, script }), colors);

/** "Return target creature card from your graveyard to the battlefield." */
export const TEST_GRAVE_CALL = spellCard('test-grave-call', 'Test Grave Call', '{1}{B}', ['Sorcery'], ['B'], {
  abilities: [
    {
      kind: 'spell',
      targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Creature'] } }],
      effect: { op: 'move', what: { target: 0 }, to: 'battlefield' },
    },
  ],
});

/** "Search your library for a basic land card, put it onto the battlefield tapped, then shuffle." */
export const TEST_WAYFINDER = spellCard('test-wayfinder', 'Test Wayfinder', '{1}{G}', ['Sorcery'], ['G'], {
  abilities: [{ kind: 'spell', effect: { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'battlefield', tapped: true } }],
});

/** "Scry 2, then draw a card." */
export const TEST_GLIMPSE = spellCard('test-glimpse', 'Test Glimpse', '{U}', ['Instant'], ['U'], {
  abilities: [{ kind: 'spell', effect: { op: 'sequence', effects: [{ op: 'scry', count: 2 }, { op: 'draw', player: 'controller', count: 1 }] } }],
});

/** "Each opponent sacrifices a creature." */
export const TEST_CULLING = spellCard('test-culling', 'Test Culling', '{1}{B}', ['Sorcery'], ['B'], {
  abilities: [{ kind: 'spell', effect: { op: 'sacrifice', player: 'opponents', what: { types: ['Creature'] }, count: 1 } }],
});

/** "Target player discards two cards." */
export const TEST_BRAIN_DRAIN = spellCard('test-brain-drain', 'Test Brain Drain', '{1}{B}', ['Sorcery'], ['B'], {
  abilities: [{ kind: 'spell', targets: [{ kind: 'player', who: 'any' }], effect: { op: 'discard', player: { target: 0 }, count: 2 } }],
});

/** "As an additional cost to cast this spell, sacrifice a creature. Draw two cards." */
export const TEST_RITES = spellCard('test-rites', 'Test Rites', '{B}', ['Instant'], ['B'], {
  abilities: [{ kind: 'spell', cost: { sacrifice: { what: { types: ['Creature'] }, count: 1 } }, effect: { op: 'draw', player: 'controller', count: 2 } }],
});

/** "Sacrifice a creature: Scry 1." */
export const TEST_ALTAR_KNIGHT = creatureCard('test-altar-knight', 'Test Altar Knight', '{B}', ['B'], [1, 1], {
  abilities: [{ kind: 'activated', cost: { sacrifice: { what: { types: ['Creature'] }, count: 1 } }, effect: { op: 'scry', count: 1 } }],
});

/** "Whenever a creature you control deals combat damage to a player, create a Treasure token." */
export const TEST_PLUNDERER = creatureCard('test-plunderer', 'Test Plunderer', '{1}{R}', ['R'], [2, 2], {
  abilities: [
    {
      kind: 'triggered',
      trigger: { on: 'dealsCombatDamage', which: { types: ['Creature'], controller: 'you' } },
      effect: { op: 'createToken', player: 'controller', count: 1, token: TREASURE_SPEC },
    },
  ],
});

/** "Whenever you cast a creature spell, you gain 1 life." */
export const TEST_HERALD = creatureCard('test-herald', 'Test Herald', '{W}', ['W'], [1, 1], {
  abilities: [{ kind: 'triggered', trigger: { on: 'castSpell', which: { types: ['Creature'] }, by: 'you' }, effect: { op: 'gainLife', player: 'controller', amount: 1 } }],
});

/** "Whenever a card leaves your graveyard, each opponent loses 1 life." */
export const TEST_GRAVE_WATCHER = creatureCard('test-grave-watcher', 'Test Grave Watcher', '{2}{B}', ['B'], [2, 3], {
  abilities: [{ kind: 'triggered', trigger: { on: 'leavesGraveyard', which: { controller: 'you' } }, effect: { op: 'loseLife', player: 'opponents', amount: 1 } }],
});

/** "Whenever a permanent is sacrificed, this deals 1 damage to each opponent." */
export const TEST_SAC_WATCHER = creatureCard('test-sac-watcher', 'Test Sac Watcher', '{1}{R}', ['R'], [2, 1], {
  abilities: [{ kind: 'triggered', trigger: { on: 'sacrificed', which: {} }, effect: { op: 'dealDamage', amount: 1, to: 'opponents' } }],
});

/**
 * "Whenever a creature you control enters, if it entered from your graveyard,
 * you may pay {G}. If you do, draw a card." — Grist's shape, invented.
 */
export const TEST_LARVA = creatureCard('test-larva', 'Test Larva', '{G}', ['G'], [1, 2], {
  abilities: [
    {
      kind: 'triggered',
      trigger: { on: 'entersBattlefield', which: { types: ['Creature'], controller: 'you' } },
      condition: { kind: 'enteredFrom', what: 'subject', zone: 'graveyard' },
      effect: { op: 'optional', prompt: 'pagar {G} para comprar um card?', cost: '{G}', then: { op: 'draw', player: 'controller', count: 1 } },
    },
  ],
});

/** "When this enters, you become the monarch." */
export const TEST_COURTIER = creatureCard('test-courtier', 'Test Courtier', '{2}{W}', ['W'], [2, 2], {
  abilities: [{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'designate', designation: 'monarch', player: 'controller' } }],
});

/** "{T}: You gain 1 life. Activate only as a sorcery." / "Pay 2 life: Draw a card." */
export const TEST_SAGE = creatureCard('test-sage', 'Test Sage', '{1}{W}', ['W'], [1, 3], {
  abilities: [
    { kind: 'activated', cost: { tap: true }, timing: 'sorcery', effect: { op: 'gainLife', player: 'controller', amount: 1 } },
    { kind: 'activated', cost: { life: 2 }, effect: { op: 'draw', player: 'controller', count: 1 } },
  ],
});

export const TEST_TREASURE_MAKER = spellCard('test-treasure-maker', 'Test Gilded Find', '{1}', ['Sorcery'], [], {
  abilities: [{ kind: 'spell', effect: { op: 'createToken', player: 'controller', count: 2, token: TREASURE_SPEC } }],
});

// --- Equipment (ADR-031) --------------------------------------------------------

const equipAbility = (mana: string): Ability => ({
  kind: 'activated',
  cost: { mana },
  timing: 'sorcery',
  targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'you' }, prompt: 'equipar qual criatura?' }],
  effect: { op: 'attach', what: 'self', to: { target: 0 } },
});

const equipment = (id: string, name: string, manaCost: string, script: FaceScript) =>
  card(id, face({ name, manaCost, types: ['Artifact'], subtypes: ['Equipment'], script }));

/** "Equipped creature gets +2/+2 and has trample. Equip {2}" */
export const TEST_BLADE = equipment('test-blade', 'Test Blade', '{2}', {
  abilities: [{ kind: 'static', applies: { hostOfSelf: true }, power: 2, toughness: 2, keywords: ['trample'] }, equipAbility('{2}')],
});

/** "Equipped creature gets +6/+0. Equip {1}" */
export const TEST_HAMMER = equipment('test-hammer', 'Test Hammer', '{1}', {
  abilities: [{ kind: 'static', applies: { hostOfSelf: true }, power: 6 }, equipAbility('{1}')],
});

/**
 * Cloud's shape, invented: "When this enters, attach up to one target
 * Equipment you control to it. Whenever this attacks, draw a card for each
 * equipped attacking creature you control. Then if its power is 7 or greater,
 * create two Treasure tokens."
 */
export const TEST_CAPTAIN = creatureCard('test-captain', 'Test Captain', '{2}{R}', ['R'], [4, 4], {
  abilities: [
    {
      kind: 'triggered',
      trigger: { on: 'entersBattlefield', which: 'self' },
      targets: [{ kind: 'object', selector: { subtypes: ['Equipment'], controller: 'you' } }],
      effect: { op: 'attach', what: { target: 0 }, to: 'self' },
    },
    {
      kind: 'triggered',
      trigger: { on: 'attacks', which: 'self' },
      effect: {
        op: 'sequence',
        effects: [
          { op: 'draw', player: 'controller', count: { count: { controller: 'you', types: ['Creature'], attacking: true, equipped: true } } },
          {
            op: 'conditional',
            if: { kind: 'compare', left: { powerOf: 'self' }, op: '>=', right: 7 },
            then: { op: 'createToken', player: 'controller', count: 2, token: TREASURE_SPEC },
          },
        ],
      },
    },
  ],
});

// --- Double-faced cards and planeswalkers (ADR-032, ADR-033) ---------------------

const walkerAbilities: Ability[] = [
  {
    kind: 'activated',
    cost: { loyalty: 1 },
    effect: { op: 'createToken', player: 'controller', count: 1, token: { name: 'Insect', colors: ['B', 'G'], types: ['Creature'], subtypes: ['Insect'], power: 1, toughness: 1, keywords: [] } },
  },
  {
    kind: 'activated',
    cost: { loyalty: -2 },
    targets: [{ kind: 'object', selector: { types: ['Artifact', 'Enchantment'] } }],
    effect: { op: 'destroy', what: { target: 0 } },
  },
  { kind: 'activated', cost: { loyalty: -6 }, effect: { op: 'draw', player: 'controller', count: 3 } },
];

const walkerFace = (name: string, loyalty: number): CardFace =>
  face({ name, types: ['Planeswalker'], supertypes: ['Legendary'], subtypes: ['Swarm'], colors: ['B', 'G'], loyalty, script: { abilities: walkerAbilities } });

/** A planeswalker: +1 Insect, −2 destroy artifact/enchantment, −6 draw three. Loyalty 3. */
export const TEST_WALKER = card('test-walker', walkerFace('Test Swarm Queen', 3), ['B', 'G']);

/**
 * Grist's shape, invented: "Whenever this or another creature you control
 * enters, if it entered from your graveyard, you may pay {G}. If you do, exile
 * this, then return it to the battlefield transformed." Back: the walker.
 */
export const TEST_LARVA_DFC: CardDefinition = {
  oracleId: 'test-larva-dfc',
  name: 'Test Hungry Larva // Test Plague Swarm',
  layout: 'transform',
  colorIdentity: ['B', 'G'],
  faces: [
    face({
      name: 'Test Hungry Larva',
      manaCost: '{G}',
      types: ['Creature'],
      supertypes: ['Legendary'],
      subtypes: ['Insect'],
      colors: ['G'],
      power: 1,
      toughness: 2,
      keywords: ['deathtouch'],
      script: {
        abilities: [
          {
            kind: 'triggered',
            trigger: { on: 'entersBattlefield', which: { types: ['Creature'], controller: 'you' } },
            condition: { kind: 'enteredFrom', what: 'subject', zone: 'graveyard' },
            effect: {
              op: 'optional',
              prompt: 'pagar {G} para transformar?',
              cost: '{G}',
              then: {
                op: 'sequence',
                effects: [
                  { op: 'move', what: 'self', to: 'exile' },
                  { op: 'move', what: 'chosen', to: 'battlefield', transformed: true },
                ],
              },
            },
          },
        ],
      },
    }),
    walkerFace('Test Plague Swarm', 3),
  ],
};

/**
 * Sephiroth's shape, invented: "Whenever another creature dies, each opponent
 * loses 1 life and you gain 1 life. If this is the fourth time this ability
 * has resolved this turn, transform this" — and the back face's emblem.
 */
export const TEST_SOLDIER_DFC: CardDefinition = {
  oracleId: 'test-soldier-dfc',
  name: 'Test Fabled Soldier // Test Winged Angel',
  layout: 'transform',
  colorIdentity: ['B'],
  faces: [
    face({
      name: 'Test Fabled Soldier',
      manaCost: '{2}{B}',
      types: ['Creature'],
      supertypes: ['Legendary'],
      subtypes: ['Soldier'],
      colors: ['B'],
      power: 3,
      toughness: 3,
      script: {
        abilities: [
          {
            kind: 'triggered',
            trigger: { on: 'dies', which: { types: ['Creature'], excludeSelf: true } },
            effect: {
              op: 'sequence',
              effects: [
                { op: 'loseLife', player: 'opponents', amount: 1 },
                { op: 'gainLife', player: 'controller', amount: 1 },
                {
                  op: 'conditional',
                  if: { kind: 'compare', left: 'resolvedThisTurn', op: '==', right: 4 },
                  then: {
                    op: 'sequence',
                    effects: [
                      { op: 'transform', what: 'self' },
                      {
                        op: 'createEmblem',
                        name: 'Test Nova',
                        text: 'Whenever a creature dies, each opponent loses 1 life and you gain 1 life.',
                        script: {
                          abilities: [
                            {
                              kind: 'triggered',
                              trigger: { on: 'dies', which: { types: ['Creature'] } },
                              effect: {
                                op: 'sequence',
                                effects: [
                                  { op: 'loseLife', player: 'opponents', amount: 1 },
                                  { op: 'gainLife', player: 'controller', amount: 1 },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    }),
    face({ name: 'Test Winged Angel', types: ['Creature'], supertypes: ['Legendary'], subtypes: ['Angel'], colors: ['B'], power: 5, toughness: 5, keywords: ['flying'], script: { abilities: [] } }),
  ],
};

/** A planeswalker that is a 1/1 Insect creature while it isn't on the battlefield (Grist, the Hunger Tide's shape). */
export const TEST_TIDE_WALKER = card(
  'test-tide-walker',
  face({
    name: 'Test Hunger Tide',
    manaCost: '{1}{B}{G}',
    types: ['Planeswalker'],
    supertypes: ['Legendary'],
    subtypes: ['Swarm'],
    colors: ['B', 'G'],
    loyalty: 3,
    script: { abilities: [{ kind: 'whileOffBattlefield', types: ['Creature'], subtypes: ['Insect'], power: 1, toughness: 1 }, ...walkerAbilities] },
  }),
  ['B', 'G'],
);

/**
 * Invented chorus: whenever a creature enters, you gain 1 life. Many copies on
 * the field fill the stack in one apply — the runaway-cap fixture (ADR-052).
 */
export const TEST_CHORUS = creatureCard('test-chorus', 'Test Chorus', '{W}', ['W'], [1, 1], {
  abilities: [
    {
      kind: 'triggered',
      trigger: { on: 'entersBattlefield', which: { types: ['Creature'] } },
      effect: { op: 'gainLife', player: 'controller', amount: 1 },
    },
  ],
});

// --- Modal spells (ADR-042) ---------------------------------------------------

/** "Choose one — • X damage to target player or planeswalker. • You gain 3 life. • Target creature gets +2/+2 until end of turn." */
export const TEST_TRIAD_CHARM = spellCard('test-triad-charm', 'Test Triad Charm', '{X}{R}', ['Instant'], ['R'], {
  abilities: [
    {
      kind: 'spell',
      modes: {
        min: 1,
        max: 1,
        list: [
          { label: 'X de dano', targets: [{ kind: 'playerOrPlaneswalker' }], effect: { op: 'dealDamage', amount: 'x', to: { target: 0 } } },
          { label: 'ganhe 3 de vida', effect: { op: 'gainLife', player: 'controller', amount: 3 } },
          { label: '+2/+2', targets: [{ kind: 'object', selector: { types: ['Creature'] } }], effect: { op: 'pump', what: { target: 0 }, power: 2, toughness: 2 } },
        ],
      },
    },
  ],
});

/**
 * "Choose two — • 2 damage to any target. • Target artifact's controller gains life equal to its mana value, then destroy it.
 * • Target creature gets -1/-1 until end of turn; -2/-2 instead if it's tapped. • Each opponent loses 2 life."
 * Every kind of target ref a mode can carry, so composing two modes has something to shift.
 */
export const TEST_TWIN_COMMAND = spellCard('test-twin-command', 'Test Twin Command', '{2}{B}', ['Instant'], ['B'], {
  abilities: [
    {
      kind: 'spell',
      modes: {
        min: 2,
        max: 2,
        list: [
          { label: '2 de dano', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 2, to: { target: 0 } } },
          {
            label: 'destrua um artefato',
            targets: [{ kind: 'object', selector: { types: ['Artifact'] } }],
            effect: {
              op: 'sequence',
              effects: [
                { op: 'gainLife', player: { controllerOf: 0 }, amount: { manaValueOf: { target: 0 } } },
                { op: 'destroy', what: { target: 0 } },
              ],
            },
          },
          {
            label: '-1/-1',
            targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
            effect: {
              op: 'conditional',
              if: { kind: 'targetIs', target: 0, selector: { tapped: true } },
              then: { op: 'pump', what: { target: 0 }, power: -2, toughness: -2 },
              else: { op: 'pump', what: { target: 0 }, power: -1, toughness: -1 },
            },
          },
          { label: 'oponentes perdem 2', effect: { op: 'loseLife', player: 'opponents', amount: 2 } },
        ],
      },
    },
  ],
});

/** "Choose one or more — • Destroy all artifacts. • Destroy all creatures. • Each player gains 2 life." No targets anywhere. */
export const TEST_OMEN_SWEEP = spellCard('test-omen-sweep', 'Test Omen Sweep', '{1}{W}', ['Sorcery'], ['W'], {
  abilities: [
    {
      kind: 'spell',
      modes: {
        min: 1,
        max: 3,
        list: [
          { label: 'destrua os artefatos', effect: { op: 'destroy', what: { each: { types: ['Artifact'] } } } },
          { label: 'destrua as criaturas', effect: { op: 'destroy', what: { each: { types: ['Creature'] } } } },
          { label: 'cada jogador ganha 2', effect: { op: 'gainLife', player: 'each', amount: 2 } },
        ],
      },
    },
  ],
});

/**
 * "Choose one. If you control a commander as you cast this spell, you may choose both instead.
 * • Creatures you control get +1/+1 until end of turn. • You gain 4 life."
 */
export const TEST_COMMAND_WILL = spellCard('test-command-will', 'Test Command Will', '{1}{G}', ['Instant'], ['G'], {
  abilities: [
    {
      kind: 'spell',
      modes: {
        min: 1,
        max: 1,
        maxIf: { condition: { kind: 'compare', left: { count: { commander: true, controller: 'you' } }, op: '>=', right: 1 }, max: 2 },
        list: [
          { label: 'suas criaturas +1/+1', effect: { op: 'pump', what: { each: { types: ['Creature'], controller: 'you' } }, power: 1, toughness: 1 } },
          { label: 'ganhe 4 de vida', effect: { op: 'gainLife', player: 'controller', amount: 4 } },
        ],
      },
    },
  ],
});

export const ALL_FIXTURES: CardDefinition[] = [
  PLAINS,
  ISLAND,
  SWAMP,
  MOUNTAIN,
  FOREST,
  TEST_BEAR,
  TEST_ANGEL,
  TEST_ASSASSIN,
  TEST_VAMPIRE,
  TEST_RAIDER,
  TEST_BOLT,
  TEST_GROWTH,
  TEST_CLERIC,
  TEST_AVENGER,
  TEST_TRAPPER,
  TEST_ORACLE,
  TEST_ARCHER,
  TEST_RHINO,
  TEST_DUELIST,
  TEST_CHAMPION,
  TEST_MARAUDER,
  TEST_ANTHEM,
  TEST_SWEEPER,
  TEST_COMMANDER,
  UNSCRIPTED_WRATH,
  UNSCRIPTED_GOLEM,
  UNSCRIPTED_COUNTER,
  TEST_DORK,
  TEST_PINGER,
  TEST_RECLAIMER,
  TEST_TINKERER,
  TEST_MANA_ROCK,
  TEST_CHANNELER,
  TEST_OBELISK,
  TEST_NEXUS,
  TEST_PLUMAGE,
  TEST_GROVE,
  TEST_SENTINEL,
  TEST_COMMAND_TOWER,
  TEST_FELLWAR_STONE,
  TEST_REFLECTING_POOL,
  TEST_COMMANDER_COLORLESS,
  TEST_BLAZE,
  TEST_PACT,
  TEST_WASTES_CALL,
  TEST_CINDER,
  TEST_DOUBLE_X,
  TEST_COMMANDER_X,
  TEST_PAINLAND,
  TEST_CHECKLAND,
  TEST_BATTLELAND,
  TEST_SLOWLAND,
  TEST_CROWD_LAND,
  TEST_SHOCKLAND,
  TEST_SNARL,
  TEST_FILTER_LAND,
  TEST_TAINTED_LAND,
  TEST_TOWER,
  TEST_SWAMPIFIER,
  TEST_GRAVE_CALL,
  TEST_WAYFINDER,
  TEST_GLIMPSE,
  TEST_CULLING,
  TEST_BRAIN_DRAIN,
  TEST_RITES,
  TEST_ALTAR_KNIGHT,
  TEST_PLUNDERER,
  TEST_HERALD,
  TEST_GRAVE_WATCHER,
  TEST_SAC_WATCHER,
  TEST_LARVA,
  TEST_COURTIER,
  TEST_SAGE,
  TEST_TREASURE_MAKER,
  TEST_BLADE,
  TEST_HAMMER,
  TEST_CAPTAIN,
  TEST_WALKER,
  TEST_LARVA_DFC,
  TEST_SOLDIER_DFC,
  TEST_TIDE_WALKER,
  TEST_CHORUS,
  TEST_TRIAD_CHARM,
  TEST_TWIN_COMMAND,
  TEST_OMEN_SWEEP,
  TEST_COMMAND_WILL,
];

export function deck(entries: [CardDefinition, number][], commanders: CardDefinition[] = []): DeckList {
  return {
    cards: entries.map(([def, count]) => ({ oracleId: def.oracleId, count })),
    ...(commanders.length ? { commanders: commanders.map((c) => c.oracleId) } : {}),
  };
}

/**
 * Test setup only: `seat` sees these objects, as if they were shown to it, so
 * a manual gesture may reach into a library or another seat's hand — the
 * engine refuses a gesture on a card its author does not see. The grant goes
 * away when the card moves.
 */
export function showTo(state: GameState, seat: Seat, ...objectIds: ObjectId[]): GameState {
  return { ...state, reveals: [...state.reveals, ...objectIds.map((objectId) => ({ objectId, to: [seat], until: null }))] };
}

/** A mono-red linear aggro list — the kind of deck a M0 bot can pilot. */
export const RED_AGGRO = deck([
  [MOUNTAIN, 24],
  [TEST_RAIDER, 20],
  [TEST_BOLT, 16],
]);

export const GREEN_STOMPY = deck([
  [FOREST, 24],
  [TEST_BEAR, 24],
  [TEST_GROWTH, 12],
]);

export const WHITE_WEENIE = deck([
  [PLAINS, 24],
  [TEST_CLERIC, 16],
  [TEST_ANGEL, 8],
  [TEST_ANTHEM, 8],
  [TEST_SWEEPER, 4],
]);
