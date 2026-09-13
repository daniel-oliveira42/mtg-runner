/**
 * Scripts for real cards — the JSON effect algebra, by exact card name.
 *
 * This file is the source of truth; `pnpm cards:script` writes it into the
 * `scripts` table of data/cards.sqlite. A card with no entry stays "papelão"
 * (ADR-004): you can still play it by hand, the bot simply never casts it.
 *
 * Every entry carries the oracle text it was written against. The writer refuses
 * to install a script whose card no longer reads that way, so a card I
 * remembered wrong — or an oracle change — fails loudly instead of quietly
 * teaching the bot a lie.
 */
import type { Color, FaceScript } from '@mtg-runner/engine';
import { LAND_SCRIPTS } from './lands';
import { CLOUD_SCRIPTS } from './decks/cloud';
import { ARAGORN_SCRIPTS } from './decks/aragorn';
import { GIADA_SCRIPTS } from './decks/giada';
import { GRIST_SCRIPTS } from './decks/grist';
import { HEARTHHULL_SCRIPTS } from './decks/hearthhull';
import { PROSPER_SCRIPTS } from './decks/prosper';
import { SEPHIROTH_SCRIPTS } from './decks/sephiroth';

export interface ScriptEntry {
  /** the card's oracle text at the time the script was written; checked before installing */
  oracleText: string;
  script: FaceScript;
  /** why this script is not a literal reading of the card, when it isn't */
  note?: string;
  /** the back face of a double-faced card, checked against that face's own oracle text (ADR-032) */
  back?: { oracleText: string; script: FaceScript };
}

/**
 * A card whose oracle text is EMPTY has no abilities at all, so this script is
 * correct by construction — no judgement call, no chance of misrepresenting the
 * card. That is why the first real decks are built out of vanilla creatures.
 */
export const VANILLA: FaceScript = { abilities: [] };

/**
 * `{T}: Add {G}.` — one mana of one color, per tap, no other cost. Since
 * ADR-022, `produces` says quantity and color options separately, so this is
 * the plain Llanowar Elves shape and no longer the ceiling of what the engine
 * takes: `[{ amount: 2, types: ['C'] }]` (Sol Ring) and a five-color "any
 * color" source are equally valid — they are missing here for want of a
 * verified oracle text, not for want of engine support.
 */
const manaDork = (color: Color): ScriptEntry => ({
  oracleText: `{T}: Add {${color}}.`,
  script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: [color] }] }] },
});

/**
 * `{T}: Add {C}.`, `{T}: Add {C}{C}.`, `{T}: Add {C}{C}{C}.` — the colorless
 * rocks ADR-022 unlocked, where quantity is `amount` and `{C}` is a mana type
 * of its own. The oracle text is built from `amount` so the entry cannot drift
 * from the shape it installs.
 */
const colorlessRock = (amount: number): ScriptEntry => ({
  oracleText: `{T}: Add ${'{C}'.repeat(amount)}.`,
  script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount, types: ['C'] }] }] },
});

/** "{T}: Add one mana of any color." — one mana, five options; NOT the same thing as five mana (ADR-022). */
const anyColorSource = (): ScriptEntry['script'] => ({
  abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }] }],
});

/** "{T}: Add one mana of any color in your commander's color identity." — Command Tower, Arcane Signet (ADR-024). */
const commanderIdentitySource = (): ScriptEntry['script'] => ({
  abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'commanderIdentity' } }] }],
});

/**
 * "Add one mana of any color/type that a land CONTROLLER controls could
 * produce." Fellwar Stone/Exotic Orchard read opponents; Reflecting Pool reads
 * the caster's own lands (ADR-024).
 */
const landColorSource = (controller: 'self' | 'opponents'): ScriptEntry['script'] => ({
  abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'lands', controller } }] }],
});

/** Prodigal Sorcerer's ability, reprinted onto a lot of bodies. */
const tapPinger = (): ScriptEntry => ({
  oracleText: '{T}: This creature deals 1 damage to any target.',
  script: {
    abilities: [
      { kind: 'activated', cost: { tap: true }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } },
    ],
  },
});

/** `{T}: Target creature gains haste until end of turn.` — pump grants the keyword, +0/+0. */
const hasteGranter = (): ScriptEntry => ({
  oracleText: '{T}: Target creature gains haste until end of turn. (It can attack and {T} this turn.)',
  script: {
    abilities: [
      {
        kind: 'activated',
        cost: { tap: true },
        targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
        effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, keywords: ['haste'] },
      },
    ],
  },
});

/**
 * Rule: only script what the algebra expresses FAITHFULLY. A card whose ability
 * the algebra cannot say is left unscripted — papelão beats a script that lies.
 * What is deliberately NOT here, and why:
 *
 * - Tar Pitcher, Skirk Prospector ("sacrifice a Goblin"): `Cost` only knows
 *   `mana`/`tap`/`sacrificeSelf`, never "sacrifice something else".
 * - Ghitu Fire-Eater ("damage equal to its power"): `Amount` has no "power of".
 * - Fire Bowman, Humble Defector ("Activate only during…"): no timing
 *   restrictions on activation, and scripting one without its restriction is a lie.
 * - Skyshroud Archer (-1/-1): `effectPolarity` reads every `pump` as friendly, so
 *   the LinearBot would aim it at its own best creature.
 *
 * Still out after ADR-022 opened up mana, each for a reason of its own:
 *
 * - Gilded Lotus ("three mana of any one color"): `amount: 3` with five types
 *   lets the three mana differ, which the card does not. `ManaYield` has no way
 *   to tie several mana to a single choice.
 * - Lotus Petal, Springleaf Drum, Treasure's own ability: a mana ability's
 *   cost may be `{T}` plus GENERIC mana (ADR-028), never a sacrifice or a tap
 *   of something else.
 *
 * ADR-028 took three out of this list: a mana ability may now carry a
 * `sideEffect` (Ancient Tomb's damage, a painland's), "enters tapped" is an
 * ability of its own (Worn Powerstone), and `{1}, {T}: Add {W}{U}` is a debt
 * paid out of the same payment (Signets, Mossfire Valley) — not yet written
 * for want of a verified oracle text, not engine support.
 *
 * Command Tower, Arcane Signet, Fellwar Stone, Exotic Orchard and Reflecting
 * Pool used to be on this list too — `ManaYield.types` was a fixed list, with
 * no way to say "your commander's color identity" or "what an opponent's land
 * could produce". ADR-024 added `ComputedManaTypes` to resolve those against
 * `GameState` at payment time instead of at script-authoring time.
 */
export const CARD_SCRIPTS: Record<string, ScriptEntry> = {
  'Giant Growth': {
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
  },

  'Titanic Growth': {
    oracleText: 'Target creature gets +4/+4 until end of turn.',
    script: {
      abilities: [
        {
          kind: 'spell',
          targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
          effect: { op: 'pump', what: { target: 0 }, power: 4, toughness: 4 },
        },
      ],
    },
  },

  'Lightning Bolt': {
    oracleText: 'Lightning Bolt deals 3 damage to any target.',
    script: {
      abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 3, to: { target: 0 } } }],
    },
  },

  Shock: {
    oracleText: 'Shock deals 2 damage to any target.',
    script: {
      abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 2, to: { target: 0 } } }],
    },
  },

  'Lava Spike': {
    oracleText: 'Lava Spike deals 3 damage to target player or planeswalker.',
    note: 'the engine has no planeswalkers (M1), so "player or planeswalker" is exactly "player" here',
    script: {
      abilities: [
        { kind: 'spell', targets: [{ kind: 'player', who: 'any' }], effect: { op: 'dealDamage', amount: 3, to: { target: 0 } } },
      ],
    },
  },

  Murder: {
    oracleText: 'Destroy target creature.',
    script: {
      abilities: [
        {
          kind: 'spell',
          targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
          effect: { op: 'destroy', what: { target: 0 } },
        },
      ],
    },
  },

  'Glorious Anthem': {
    oracleText: 'Creatures you control get +1/+1.',
    script: {
      abilities: [{ kind: 'static', applies: { types: ['Creature'], controller: 'you' }, power: 1, toughness: 1 }],
    },
  },

  // --- Mana abilities (ADR-014, ADR-022) ----------------------------------
  // Never on the stack, never a priority option: `manaSources` taps these the
  // same way it taps a Forest.

  'Llanowar Elves': manaDork('G'),
  'Elvish Mystic': manaDork('G'),
  'Fyndhorn Elves': manaDork('G'),
  'Druid of the Cowl': manaDork('G'),
  'Golden Hind': manaDork('G'),
  'Leaf Gilder': manaDork('G'),
  'Orochi Sustainer': manaDork('G'),
  'Wirewood Elf': manaDork('G'),
  'Woodland Mystic': manaDork('G'),
  'Goobbue Gardener': manaDork('G'),
  'Skyshroud Troopers': manaDork('G'),
  'Sisters of the Flame': manaDork('R'),
  // Artifact creatures, so summoning sickness still applies to their {T}.
  'Iron Myr': manaDork('R'),
  'Gold Myr': manaDork('W'),
  'Silver Myr': manaDork('U'),
  'Leaden Myr': manaDork('B'),
  'Copper Myr': manaDork('G'),

  // Colorless: `{C}` is a mana type, not a color, so these needed ADR-022 to
  // exist at all — `Color` had nowhere to put them.
  'Boreal Druid': colorlessRock(1),
  Manakin: colorlessRock(1),
  'Palladium Myr': colorlessRock(2),

  // More than one mana per tap — the Sol Ring shape, which is what `amount`
  // separated out of `produces`.
  'Sol Ring': colorlessRock(2),
  "Ur-Golem's Eye": colorlessRock(2),
  'Thran Dynamo': colorlessRock(3),

  // A Basic Land with no basic land type: it taps for mana only through this
  // script. `installBasicLands` leaves it alone precisely because its oracle
  // text is not empty.
  Wastes: colorlessRock(1),

  'Birds of Paradise': {
    oracleText: 'Flying\n{T}: Add one mana of any color.',
    note: 'flying is carried by the import as a keyword, so the script only has to say the mana ability',
    script: anyColorSource(),
  },

  // Color options resolved from GameState at payment time, not fixed at
  // authoring time (ADR-024).
  'Command Tower': {
    oracleText: "{T}: Add one mana of any color in your commander's color identity.",
    script: commanderIdentitySource(),
  },
  'Arcane Signet': {
    oracleText: "{T}: Add one mana of any color in your commander's color identity.",
    script: commanderIdentitySource(),
  },
  'Fellwar Stone': {
    oracleText: '{T}: Add one mana of any color that a land an opponent controls could produce.',
    script: landColorSource('opponents'),
  },
  'Exotic Orchard': {
    oracleText: '{T}: Add one mana of any color that a land an opponent controls could produce.',
    script: landColorSource('opponents'),
  },
  'Reflecting Pool': {
    oracleText: '{T}: Add one mana of any type that a land you control could produce.',
    script: landColorSource('self'),
  },

  // --- Activated abilities (ADR-014) --------------------------------------

  // A mana ability and a {N},{T},Sacrifice ability on the same card: the mana
  // half never uses the stack, the draw half does, and neither can tap the
  // other's source twice (ADR-015's `exclude`).
  'Mind Stone': {
    oracleText: '{T}: Add {C}.\n{1}, {T}, Sacrifice this artifact: Draw a card.',
    script: {
      abilities: [
        { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] },
        {
          kind: 'activated',
          cost: { mana: '{1}', tap: true, sacrificeSelf: true },
          effect: { op: 'draw', player: 'controller', count: 1 },
        },
      ],
    },
  },

  'Hedron Archive': {
    oracleText: '{T}: Add {C}{C}.\n{2}, {T}, Sacrifice this artifact: Draw two cards.',
    script: {
      abilities: [
        { kind: 'mana', cost: { tap: true }, produces: [{ amount: 2, types: ['C'] }] },
        {
          kind: 'activated',
          cost: { mana: '{2}', tap: true, sacrificeSelf: true },
          effect: { op: 'draw', player: 'controller', count: 2 },
        },
      ],
    },
  },

  'Dreamstone Hedron': {
    oracleText: '{T}: Add {C}{C}{C}.\n{3}, {T}, Sacrifice this artifact: Draw three cards.',
    script: {
      abilities: [
        { kind: 'mana', cost: { tap: true }, produces: [{ amount: 3, types: ['C'] }] },
        {
          kind: 'activated',
          cost: { mana: '{3}', tap: true, sacrificeSelf: true },
          effect: { op: 'draw', player: 'controller', count: 3 },
        },
      ],
    },
  },

  'Prodigal Pyromancer': tapPinger(),
  'Viashino Fangtail': tapPinger(),

  'Bloodlust Inciter': hasteGranter(),
  'Goblin Motivator': hasteGranter(),
  'Axgard Cavalry': hasteGranter(),

  'Goblin Fireslinger': {
    oracleText: '{T}: This creature deals 1 damage to target player or planeswalker.',
    note: 'the engine has no planeswalkers (M1), so "player or planeswalker" is exactly "player" here',
    script: {
      abilities: [
        {
          kind: 'activated',
          cost: { tap: true },
          targets: [{ kind: 'player', who: 'any' }],
          effect: { op: 'dealDamage', amount: 1, to: { target: 0 } },
        },
      ],
    },
  },

  Fireslinger: {
    oracleText: '{T}: This creature deals 1 damage to any target and 1 damage to you.',
    script: {
      abilities: [
        {
          kind: 'activated',
          cost: { tap: true },
          targets: [{ kind: 'any' }],
          effect: {
            op: 'sequence',
            effects: [
              { op: 'dealDamage', amount: 1, to: { target: 0 } },
              { op: 'dealDamage', amount: 1, to: 'controller' },
            ],
          },
        },
      ],
    },
  },

  'Scattershot Archer': {
    oracleText: '{T}: This creature deals 1 damage to each creature with flying.',
    script: {
      abilities: [
        {
          kind: 'activated',
          cost: { tap: true },
          effect: { op: 'dealDamage', amount: 1, to: { each: { types: ['Creature'], keyword: 'flying' } } },
        },
      ],
    },
  },

  // Sacrificing the source is a cost, so it is already in the graveyard when the
  // ability resolves (CR 602.2h) — the damage happens anyway.
  'Mogg Fanatic': {
    oracleText: 'Sacrifice this creature: It deals 1 damage to any target.',
    script: {
      abilities: [
        {
          kind: 'activated',
          cost: { sacrificeSelf: true },
          targets: [{ kind: 'any' }],
          effect: { op: 'dealDamage', amount: 1, to: { target: 0 } },
        },
      ],
    },
  },

  Frostling: {
    oracleText: 'Sacrifice this creature: It deals 1 damage to target creature.',
    script: {
      abilities: [
        {
          kind: 'activated',
          cost: { sacrificeSelf: true },
          targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
          effect: { op: 'dealDamage', amount: 1, to: { target: 0 } },
        },
      ],
    },
  },

  // --- X in the cost (ADR-025) ---------------------------------------------
  // `amount: 'x'`/`count: 'x'` reads the value chosen when the spell or
  // ability was put on the stack (CR 601.2b/602.2b). Fireball-style "divided
  // as you choose among any number of targets" and "spend only R mana on X"
  // still don't fit the algebra — see the header for what stays out and why.

  Blaze: {
    oracleText: 'Blaze deals X damage to any target.',
    script: {
      abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 'x', to: { target: 0 } } }],
    },
  },

  'Secure the Wastes': {
    oracleText: 'Create X 1/1 white Warrior creature tokens.',
    script: {
      abilities: [
        {
          kind: 'spell',
          effect: {
            op: 'createToken',
            player: 'controller',
            count: 'x',
            token: { name: 'Warrior', colors: ['W'], types: ['Creature'], subtypes: ['Warrior'], power: 1, toughness: 1, keywords: [] },
          },
        },
      ],
    },
  },

  'Damnable Pact': {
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
  },

  'Cinder Elemental': {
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
  },

  // --- Nonbasic lands of the friends' decks (ADR-028) — see lands.ts ------
  ...LAND_SCRIPTS,

  // --- The friends' decks (F6) — see decks/*.ts ----------------------------
  ...GRIST_SCRIPTS,
  ...CLOUD_SCRIPTS,
  ...SEPHIROTH_SCRIPTS,
  ...PROSPER_SCRIPTS,
  ...ARAGORN_SCRIPTS,
  ...GIADA_SCRIPTS,
  ...HEARTHHULL_SCRIPTS,
};
