/**
 * Runs the authoritative host for a real LAN game.
 * `pnpm host [seed] [port] [botSeats]` — e.g. `pnpm host 1 8787 2,3` makes
 * seats 2 and 3 LinearBots, so only seats 0 and 1 need to connect.
 *
 * Every other seat — including the hosting player's own — connects over
 * WebSocket as just another client (see apps/desktop/src/server/hostServer.ts);
 * join with `ws://<host-ip>:<port>/?seat=<n>`. Bot seats are decided upfront,
 * here, by whoever runs the host — there is no live lobby that waits and
 * auto-promotes a seat nobody joined (V1.2 passo 3c-iii keeps it this simple
 * on purpose; a real waiting-room protocol is future work, not this).
 *
 * Decks are the engine's test fixtures, not real Commander bundles: those
 * come from `apps/desktop/src/game/setup.ts`, which needs Vite's
 * `import.meta.glob` to load `../decks/*.json` and can't run under plain
 * Node/tsx. Wiring real decks into a networked game is future work too.
 */
import { fixtures, type GameConfig, type PlayerController, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host } from '../apps/desktop/src/game/host';
import { createHostServer } from '../apps/desktop/src/server/hostServer';

const seed = Number(process.argv[2] ?? 1);
const port = Number(process.argv[3] ?? 8787);
const botSeats = (process.argv[4] ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map(Number) as Seat[];

const decks = [fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, fixtures.WHITE_WEENIE, fixtures.RED_AGGRO];
const config: GameConfig = {
  seed,
  format: 'freeform',
  defs: fixtures.ALL_FIXTURES,
  players: decks.map((deck, seat) => ({ name: `seat ${seat}`, deck, manualAllowed: !botSeats.includes(seat as Seat) })),
};

const bots = new Map<Seat, PlayerController>(botSeats.map((seat) => [seat, new LinearBot(seat)]));
const host = new Host({ bots });
await host.create(config);

const server = await createHostServer(host, { port, seatCount: config.players.length });
const humanSeats = config.players.map((_, seat) => seat as Seat).filter((seat) => !botSeats.includes(seat));
console.log(`host ouvindo em ws://<seu-ip-na-lan>:${server.port}`);
console.log(`assentos pra conectar: ${humanSeats.join(', ')}${botSeats.length ? ` — assentos com bot: ${botSeats.join(', ')}` : ''}`);
