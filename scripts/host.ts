/**
 * Runs the authoritative host for a real LAN game.
 * `pnpm host [seed] [port] [botSeats] [firstPlayer]` — e.g. `pnpm host 1 8787 2,3 d20`
 * makes seats 2 and 3 LinearBots and has everyone roll a d20 for who starts;
 * `firstPlayer` is `d20`, `random`, or omitted (today's default: seat 0 starts, ADR-051).
 *
 * Every other seat — including the hosting player's own — connects over
 * WebSocket as just another client (see apps/desktop/src/server/hostServer.ts);
 * join with `ws://<host-ip>:<port>/?seat=<n>`. Bot seats are decided upfront,
 * here, by whoever runs the host. The online waiting room (V1.2.1 I2) lives on
 * the edge Durable Object, not in this LAN process.
 *
 * Decks are the engine's test fixtures, not real Commander bundles: those
 * come from `apps/desktop/src/game/setup.ts`, which needs Vite's
 * `import.meta.glob` to load `../decks/*.json` and can't run under plain
 * Node/tsx. Wiring real decks into a networked game is future work too.
 */
import { fixtures, type GameConfig, type PlayerController, type Seat, type StartingPlayerRule } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host } from '@mtg-runner/host';
import { createHostServer } from '../apps/desktop/src/server/hostServer';

const seed = Number(process.argv[2] ?? 1);
const port = Number(process.argv[3] ?? 8787);
const botSeats = (process.argv[4] ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map(Number) as Seat[];
const firstPlayerArg = process.argv[5];
const firstPlayer: StartingPlayerRule | undefined =
  firstPlayerArg === 'd20' || firstPlayerArg === 'random' ? firstPlayerArg : undefined;

const decks = [fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, fixtures.WHITE_WEENIE, fixtures.RED_AGGRO];
const config: GameConfig = {
  seed,
  format: 'freeform',
  defs: fixtures.ALL_FIXTURES,
  players: decks.map((deck, seat) => ({ name: `seat ${seat}`, deck, manualAllowed: !botSeats.includes(seat as Seat) })),
  ...(firstPlayer ? { startingPlayer: firstPlayer } : {}),
};

const bots = new Map<Seat, PlayerController>(botSeats.map((seat) => [seat, new LinearBot(seat)]));
const host = new Host({ bots });
await host.create(config);

const server = await createHostServer(host, { port, seatCount: config.players.length });
const humanSeats = config.players.map((_, seat) => seat as Seat).filter((seat) => !botSeats.includes(seat));
console.log(`host ouvindo em ws://<seu-ip-na-lan>:${server.port}`);
console.log(`assentos pra conectar: ${humanSeats.join(', ')}${botSeats.length ? ` — assentos com bot: ${botSeats.join(', ')}` : ''}`);
