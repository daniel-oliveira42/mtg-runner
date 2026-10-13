import { tr } from '../i18n';
/**
 * The table's seats and decks.
 *
 * Four seats, one controller each (ADR-023): `YOU` is the seat this client
 * plays and every other seat is filled by a bot until there is a person in it.
 * That is the shape the network needs (ADR-021) — a seat does not know whether
 * its controller is in the room, on the wire or a bot.
 *
 * Real decks come from bundles exported by `pnpm cards:deck` (ADR-011). The
 * friends' Commander lists live in git so Cloudflare and a fresh clone see
 * those tables, not fixtures. `import.meta.glob` still treats a missing folder
 * as a normal state: fewer than two bundles falls back to the engine fixtures
 * instead of failing to build.
 */
import { fixtures, seedRng, shuffleInPlace, type CardDefinition, type DeckList, type GameConfig, type OracleId, type Seat, type StartingPlayerRule } from '@mtg-runner/engine';
import { registerBundleArt } from './artRegistry';
import type { DeckBundle } from './deck';

/** Seats at the table. Four is the format (ADR-021); the engine takes any number ≥ 2. */
export const SEATS: Seat[] = [0, 1, 2, 3];

/** The seat this client plays. V1.2's lobby turns it into a choice; today it is always the first. */
export const YOU: Seat = 0;

/** Seats with nobody in them — filled by `LinearBot` so a table of one person still plays. */
export const BOT_SEATS: Seat[] = SEATS.filter((s) => s !== YOU);

const modules = import.meta.glob<DeckBundle>('../decks/*.json', { eager: true, import: 'default' });

export const BUNDLES: DeckBundle[] = Object.entries(modules)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, bundle]) => bundle);

export const hasRealDecks = BUNDLES.length >= 2;

for (const b of BUNDLES) registerBundleArt(b);

export { artOf } from './artRegistry';

export interface TableSetup {
  config: GameConfig;
  /** what each seat is playing, indexed by seat, for the UI to say so */
  labels: string[];
  real: boolean;
}

const FIXTURE_DECKS: { name: string; list: DeckList }[] = [
  { name: 'RED_AGGRO (fixtures)', list: fixtures.RED_AGGRO },
  { name: 'GREEN_STOMPY (fixtures)', list: fixtures.GREEN_STOMPY },
  { name: 'WHITE_WEENIE (fixtures)', list: fixtures.WHITE_WEENIE },
];

/** The pool a `yourDeckIndex` from `deckOptions()` indexes into — same source, same order. */
const POOL: { name: string; list: DeckList }[] = hasRealDecks ? BUNDLES : FIXTURE_DECKS;

export interface DeckOption {
  index: number;
  name: string;
  stats?: DeckBundle['stats'];
}

/** What the deck-picker lobby lists — one entry per `POOL` index, real stats when we have them. */
export function deckOptions(): DeckOption[] {
  return hasRealDecks
    ? BUNDLES.map((b, index) => ({ index, name: b.name, stats: b.stats }))
    : FIXTURE_DECKS.map((d, index) => ({ index, name: d.name }));
}

const nameOf = (seat: Seat) => (seat === YOU ? tr("Você") : `LinearBot ${seat}`);

/**
 * `source` in seed-shuffled order, so with at least as many decks as seats
 * every seat gets a distinct one — no `Math.random` (convention), and the
 * same seed always deals the same table. With fewer decks than seats (today:
 * three fixture lists for four seats) the cycle after the shuffle is what
 * repeats, so which pair mirrors which is randomized too instead of always
 * being "seat 2 mirrors seat 0". Four decks chosen by four people is V1.4.
 */
function shuffledDecks<T>(seed: number, source: readonly T[]): T[] {
  const shuffled = [...source];
  shuffleInPlace(seedRng(seed), shuffled);
  return shuffled;
}

/**
 * Bot seats split whatever is left of `pool` once `yourIndex` is taken out —
 * seed-shuffled, so no `Math.random` and the same seed always deals the same
 * bots. Fewer remaining decks than bot seats (three fixtures minus your pick)
 * degrades the same way `shuffledDecks` always has: the post-shuffle cycle
 * repeats instead of failing.
 */
export function assignBotDecks<T>(seed: number, pool: readonly T[], yourIndex: number, botSeats: readonly Seat[]): Map<Seat, T> {
  const rest = pool.filter((_, i) => i !== yourIndex);
  const shuffled = shuffledDecks(seed, rest);
  return new Map(botSeats.map((seat, i) => [seat, shuffled[i % shuffled.length]!]));
}

/**
 * The deck you play: a `POOL` index (catalog, offline) or a bundle the edge
 * resolved from a workshop decklist. A custom deck takes nothing out of the
 * pool, so the bots draw from all of it.
 */
export type YourDeck = number | DeckBundle;

function yourPick(yourDeck: YourDeck): { name: string; list: DeckList } {
  return typeof yourDeck === 'number' ? POOL[yourDeck]! : yourDeck;
}

/** Every definition the table can meet: the pool's, plus a custom deck's own. */
function tableDefs(yourDeck: YourDeck): CardDefinition[] {
  const defs = new Map<OracleId, CardDefinition>();
  if (hasRealDecks) for (const bundle of BUNDLES) for (const d of bundle.defs) defs.set(d.oracleId, d);
  else for (const d of fixtures.ALL_FIXTURES) defs.set(d.oracleId, d);
  if (typeof yourDeck !== 'number') {
    for (const d of yourDeck.defs) defs.set(d.oracleId, d);
    registerBundleArt(yourDeck);
  }
  return [...defs.values()];
}

/** A custom deck is Commander whatever the build fell back to; a fixture list is not. */
const formatFor = (yourDeck: YourDeck) => (hasRealDecks || typeof yourDeck !== 'number' ? 'commander' : 'freeform');

export function tableSetup(seed: number, yourDeck: YourDeck, startingPlayer?: StartingPlayerRule): TableSetup {
  const yourIndex = typeof yourDeck === 'number' ? yourDeck : -1;
  const botDecks = assignBotDecks(seed, POOL, yourIndex, BOT_SEATS);
  const picks = new Map<Seat, { name: string; list: DeckList }>([[YOU, yourPick(yourDeck)], ...botDecks]);

  return {
    real: hasRealDecks,
    labels: SEATS.map((seat) => picks.get(seat)!.name),
    config: {
      seed,
      format: formatFor(yourDeck),
      defs: tableDefs(yourDeck),
      players: SEATS.map((seat) => ({
        name: nameOf(seat),
        deck: picks.get(seat)!.list,
        ...(seat === YOU ? {} : { manualAllowed: false }),
      })),
      // ADR-051: the host (here, the solo player themselves) picks how the
      // first player is decided; omitted keeps today's default (seat 0).
      ...(startingPlayer ? { startingPlayer } : {}),
    },
  };
}

export const tableConfig = (seed: number, yourDeck: YourDeck, startingPlayer?: StartingPlayerRule): GameConfig =>
  tableSetup(seed, yourDeck, startingPlayer).config;

/**
 * Goldfish: you and your deck alone, at the hand-played table (`play: 'table'`)
 * — one seat, no bot, no opponent. Not `tableSetup` with a flag flipped: that
 * one fills the table with bots, and a table game refuses bots.
 */
export function goldfishConfig(seed: number, yourDeck: YourDeck): GameConfig {
  return {
    seed,
    format: formatFor(yourDeck),
    defs: tableDefs(yourDeck),
    players: [{ name: nameOf(YOU), deck: yourPick(yourDeck).list, manualAllowed: true }],
    play: 'table',
  };
}
