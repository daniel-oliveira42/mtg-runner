/**
 * The M3 table: two seats, fixture decks, freeform rules.
 *
 * `freeform` (20 life, no command zone) is what scripts/sim.ts and the engine
 * tests use for fixture decks — RED_AGGRO and GREEN_STOMPY have no commander,
 * so Commander's 40 life and command zone would just be noise here.
 */
import { fixtures, type GameConfig, type Seat } from '@mtg-runner/engine';

export const HUMAN_SEAT: Seat = 0;
export const BOT_SEAT: Seat = 1;

export function tableConfig(seed: number): GameConfig {
  return {
    seed,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'Você', deck: fixtures.RED_AGGRO },
      { name: 'LinearBot', deck: fixtures.GREEN_STOMPY, manualAllowed: false },
    ],
  };
}
