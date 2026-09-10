/**
 * The table's decks.
 *
 * Real decks come from bundles exported by `pnpm cards:deck` (ADR-011). They are
 * gitignored — regenerable from decks/*.txt plus data/cards.sqlite — so a fresh
 * clone has none, and the table falls back to the engine fixtures instead of
 * failing to build. `import.meta.glob` is what makes a missing bundle a normal
 * state rather than a broken import.
 */
import { fixtures, type CardDefinition, type GameConfig, type OracleId, type Seat } from '@mtg-runner/engine';
import type { DeckBundle } from './deck';

export const HUMAN_SEAT: Seat = 0;
export const BOT_SEAT: Seat = 1;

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
  /** what the seats are actually playing, for the UI to say so */
  labels: [string, string];
  real: boolean;
}

export function tableSetup(seed: number): TableSetup {
  if (hasRealDecks) {
    const [a, b] = [BUNDLES[0]!, BUNDLES[1]!];
    const defs = new Map<OracleId, CardDefinition>();
    for (const bundle of [a, b]) for (const d of bundle.defs) defs.set(d.oracleId, d);
    return {
      real: true,
      labels: [a.name, b.name],
      config: {
        seed,
        format: 'commander',
        defs: [...defs.values()],
        players: [
          { name: 'Você', deck: a.list },
          { name: 'LinearBot', deck: b.list, manualAllowed: false },
        ],
      },
    };
  }

  // No bundles: the fixture duel from M3 step one, so the table always runs.
  return {
    real: false,
    labels: ['RED_AGGRO (fixtures)', 'GREEN_STOMPY (fixtures)'],
    config: {
      seed,
      format: 'freeform',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'Você', deck: fixtures.RED_AGGRO },
        { name: 'LinearBot', deck: fixtures.GREEN_STOMPY, manualAllowed: false },
      ],
    },
  };
}

export const tableConfig = (seed: number): GameConfig => tableSetup(seed).config;
