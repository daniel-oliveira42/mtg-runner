/**
 * Shared token specs for the cardboard palette (ADR-027). Treasure is the one
 * that MUST be scripted: there is no `manual.addMana`, so an unscripted Treasure
 * is a dead permanent. Sacrifice-for-mana is still cardboard — tap via the
 * planner, then move the token to the graveyard by hand.
 */
import type { TokenSpec } from './cards';

export const TREASURE_TOKEN: TokenSpec = {
  name: 'Treasure',
  colors: [],
  types: ['Artifact'],
  subtypes: ['Treasure'],
  keywords: [],
  script: {
    abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }] }],
  },
};

export const INSECT_TOKEN: TokenSpec = {
  name: 'Insect',
  colors: ['B', 'G'],
  types: ['Creature'],
  subtypes: ['Insect'],
  power: 1,
  toughness: 1,
  keywords: [],
};

export const ZOMBIE_DRUID_TOKEN: TokenSpec = {
  name: 'Zombie Druid',
  colors: ['B'],
  types: ['Creature'],
  subtypes: ['Zombie', 'Druid'],
  power: 2,
  toughness: 2,
  keywords: [],
};

export const BEAR_TOKEN: TokenSpec = {
  name: 'Bear',
  colors: ['G'],
  types: ['Creature'],
  subtypes: ['Bear'],
  power: 2,
  toughness: 2,
  keywords: [],
};

export const TOKEN_PALETTE: TokenSpec[] = [TREASURE_TOKEN, INSECT_TOKEN, ZOMBIE_DRUID_TOKEN, BEAR_TOKEN];
