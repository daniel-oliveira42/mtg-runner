/**
 * The table's seats and decks.
 *
 * Four seats, one controller each (ADR-023): `YOU` is the seat this client
 * plays and every other seat is filled by a bot until there is a person in it.
 * That is the shape the network needs (ADR-021) — a seat does not know whether
 * its controller is in the room, on the wire or a bot.
 *
 * Real decks come from bundles exported by `pnpm cards:deck` (ADR-011). They are
 * gitignored — regenerable from decks/*.txt plus data/cards.sqlite — so a fresh
 * clone has none, and the table falls back to the engine fixtures instead of
 * failing to build. `import.meta.glob` is what makes a missing bundle a normal
 * state rather than a broken import.
 */
import { fixtures, type CardDefinition, type DeckList, type GameConfig, type OracleId, type Seat } from '@mtg-runner/engine';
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

/** oracleId → cached art file, across every loaded bundle. */
const ART: Record<OracleId, string> = {};
for (const b of BUNDLES) Object.assign(ART, b.art);

export function artOf(oracleId: OracleId): string | undefined {
  const file = ART[oracleId];
  return file ? `${import.meta.env.BASE_URL}cards/${file}` : undefined;
}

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

const nameOf = (seat: Seat) => (seat === YOU ? 'Você' : `LinearBot ${seat}`);

/**
 * One deck per seat. There are fewer decks than seats in every state that
 * exists today — two exported bundles, three fixture lists, four seats — so
 * decks cycle rather than the table refusing to start. Four decks chosen by
 * four people is V1.4.
 */
export function tableSetup(seed: number): TableSetup {
  const picks = SEATS.map((seat) =>
    hasRealDecks
      ? { name: BUNDLES[seat % BUNDLES.length]!.name, list: BUNDLES[seat % BUNDLES.length]!.list }
      : FIXTURE_DECKS[seat % FIXTURE_DECKS.length]!,
  );

  const defs = new Map<OracleId, CardDefinition>();
  if (hasRealDecks) for (const bundle of BUNDLES) for (const d of bundle.defs) defs.set(d.oracleId, d);
  else for (const d of fixtures.ALL_FIXTURES) defs.set(d.oracleId, d);

  return {
    real: hasRealDecks,
    labels: picks.map((p) => p.name),
    config: {
      seed,
      format: hasRealDecks ? 'commander' : 'freeform',
      defs: [...defs.values()],
      players: SEATS.map((seat) => ({
        name: nameOf(seat),
        deck: picks[seat]!.list,
        ...(seat === YOU ? {} : { manualAllowed: false }),
      })),
    },
  };
}

export const tableConfig = (seed: number): GameConfig => tableSetup(seed).config;
