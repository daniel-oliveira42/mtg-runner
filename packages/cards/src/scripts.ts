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
import type { FaceScript } from '@mtg-runner/engine';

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
 * Rule: only script what the algebra expresses FAITHFULLY. Activated and mana
 * abilities are M1, so a card that has one is left unscripted rather than
 * scripted as though it did not — a wrong script is worse than no script.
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
};
