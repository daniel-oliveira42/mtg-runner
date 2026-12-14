/**
 * Headless bot-vs-bot simulation. `pnpm sim [seed] [games]`
 * Prints per-game turn count and winner, and a short event log for the first game.
 */
import { fixtures, runGame, type GameEvent } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';

const seed = Number(process.argv[2] ?? 1);
const games = Number(process.argv[3] ?? 5);

if (process.argv.length > 4 || !Number.isSafeInteger(seed) || !Number.isSafeInteger(games) || games < 1) {
  console.error('Usage: pnpm sim [integer seed] [positive game count]');
  process.exit(1);
}

const describe = (e: GameEvent): string | null => {
  switch (e.type) {
    case 'turnBegan': return `--- turn ${e.turn} (seat ${e.active})`;
    case 'landPlayed': return `  seat ${e.seat} plays a land`;
    case 'spellCast': return `  seat ${e.seat} casts ${e.name}${e.targets.length ? ' → ' + JSON.stringify(e.targets) : ''}`;
    case 'attackersDeclared': return e.attackers.length ? `  seat ${e.seat} attacks with ${e.attackers.length}` : null;
    case 'blockersDeclared': return e.blockers.length ? `  seat ${e.seat} blocks ${e.blockers.length}` : null;
    case 'damageDealt': return e.target.kind === 'player' ? `  ${e.amount} dmg → seat ${e.target.seat} (${e.lifeAfter})` : null;
    case 'playerLost': return `  seat ${e.seat} lost (${e.reason})`;
    case 'gameEnded': return `=== winner: seat ${e.winner}`;
    default: return null;
  }
};

for (let i = 0; i < games; i++) {
  const s = seed + i;
  const log: string[] = [];
  const r = await runGame(
    {
      seed: s,
      format: 'freeform',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'red', deck: fixtures.RED_AGGRO, manualAllowed: false },
        { name: 'white', deck: fixtures.WHITE_WEENIE, manualAllowed: false },
      ],
    },
    [new LinearBot(0), new LinearBot(1, { cautious: true })],
    i === 0 ? {
      onStep: ({ event }) => {
        const line = describe(event);
        if (line) log.push(line);
      },
    } : {},
  );
  console.log(`seed ${s}: ${r.state.turn.number} turns, ${r.decisions} decisions, ${r.events} events, winner seat ${r.state.over?.winner}`);
  if (i === 0) console.log(log.join('\n'));
}
