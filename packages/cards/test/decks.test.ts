/**
 * The friends' real decks, played by the fuzzer at a table of four (F6). The
 * scripts are data that ships to the table: this is where one that throws, or
 * leaves the game without a pending decision, shows up — not in a friend's
 * game. Every seed puts the deck being scripted in play.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { apply, createGame, project, type CardDefinition, type DeckList, type GameConfig } from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';

const DIR = resolve(fileURLToPath(new URL('../../../apps/desktop/src/decks', import.meta.url)));
const bundles = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => ({ ...(JSON.parse(readFileSync(resolve(DIR, f), 'utf8')) as { list: DeckList; defs: CardDefinition[] }), name: f.replace('.json', '') }));

function table(seed: number, featured: string): GameConfig {
  const first = bundles.find((b) => b.name === featured)!;
  const others = bundles.filter((b) => b.name !== featured);
  const seats = [first, ...[0, 1, 2].map((i) => others[(seed + i) % others.length]!)];
  const defs = new Map<string, CardDefinition>();
  for (const b of seats) for (const d of b.defs) defs.set(d.oracleId, d);
  return {
    seed,
    format: 'commander',
    defs: [...defs.values()],
    players: seats.map((b, i) => ({ name: `${b.name}-${i}`, deck: b.list, manualAllowed: false })),
  };
}

async function play(config: GameConfig, maxDecisions: number): Promise<{ decisions: number; over: boolean }> {
  const controllers = config.players.map((_, i) => (i % 2 === 0 ? new RandomController(config.seed * 7 + i, 0.15) : new LinearBot(i)));
  let r = createGame(config);
  let decisions = 0;
  while (!r.state.over && decisions < maxDecisions) {
    const req = r.pending;
    if (!req) throw new Error('the game is running with no pending decision');
    const choice = await controllers[req.seat]!.decide(project(r.state, req.seat), req);
    const next = apply(r.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
    if (next.error) throw new Error(`seat ${req.seat} (${req.kind}): ${next.error}`);
    r = next;
    decisions++;
  }
  return { decisions, over: !!r.state.over };
}

describe.each(['grist', 'cloud', 'sephiroth', 'prosper', 'aragorn', 'giada', 'hearthhull'])('the %s deck at a table of four', (featured) => {
  it.each([1, 2, 3, 4, 5, 6])('seed %i plays without an engine error', async (seed) => {
    const { decisions } = await play(table(seed, featured), 1200);
    expect(decisions).toBeGreaterThan(50);
  }, 60_000);
});
