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

export interface ScriptEntry {
  /** the card's oracle text at the time the script was written; checked before installing */
  oracleText: string;
  script: FaceScript;
  /** why this script is not a literal reading of the card, when it isn't */
  note?: string;
}

/**
 * A card whose oracle text is EMPTY has no abilities at all, so this script is
 * correct by construction — no judgement call, no chance of misrepresenting the
 * card. That is why the first real decks are built out of vanilla creatures.
 */
export const VANILLA: FaceScript = { abilities: [] };

/**
 * `{T}: Add {C}.` — the whole shape ADR-014 allows: one mana, per tap, no other
 * cost. `produces` holds the colors the source can make, and M0 wants exactly
 * one, so this covers Llanowar Elves and stops short of Birds of Paradise.
 */
const manaDork = (color: Color): ScriptEntry => ({
  oracleText: `{T}: Add {${color}}.`,
  script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [color] }] },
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
 * - Birds of Paradise ("add one mana of any color"): `produces` means "colors it
 *   can make" to `manaSources` but "mana per activation" to `validateScriptForM0`,
 *   so all five colors would be rejected as if it were a Sol Ring. Schema change.
 * - Boreal Druid, Manakin ({C}): `Color` is W/U/B/R/G — colorless is not a color.
 * - Tar Pitcher, Skirk Prospector ("sacrifice a Goblin"): `Cost` only knows
 *   `mana`/`tap`/`sacrificeSelf`, never "sacrifice something else".
 * - Ghitu Fire-Eater ("damage equal to its power"): `Amount` has no "power of".
 * - Fire Bowman, Humble Defector ("Activate only during…"): no timing
 *   restrictions on activation, and scripting one without its restriction is a lie.
 * - Skyshroud Archer (-1/-1): `effectPolarity` reads every `pump` as friendly, so
 *   the LinearBot would aim it at its own best creature.
 *
 * Also avoid any card carrying BOTH a mana ability and an `{N}, {T}:` activated
 * one: `activateOptionFor` checks payment with the source untapped while
 * `finishActivate` taps it first, so the option is offered and then throws.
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

  // --- Mana abilities (ADR-014) -------------------------------------------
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
  // An artifact creature, so summoning sickness still applies to its {T}.
  'Iron Myr': manaDork('R'),

  // --- Activated abilities (ADR-014) --------------------------------------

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
};
