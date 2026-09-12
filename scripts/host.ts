/**
 * Runs the authoritative host for a real LAN game. `pnpm host [seed] [port]`
 *
 * Every seat — including the hosting player's own — connects over WebSocket
 * as just another client (see apps/desktop/src/server/hostServer.ts); join
 * with `ws://<host-ip>:<port>/?seat=<n>`. No lobby yet (V1.2 passo 3): an
 * unconnected seat just sits there waiting, it does not become a bot.
 *
 * Decks are the engine's test fixtures, not real Commander bundles: those
 * come from `apps/desktop/src/game/setup.ts`, which needs Vite's
 * `import.meta.glob` to load `../decks/*.json` and can't run under plain
 * Node/tsx. Wiring real decks into a networked game is passo 3's job too.
 */
import { fixtures, type GameConfig } from '@mtg-runner/engine';
import { Host } from '../apps/desktop/src/game/host';
import { createHostServer } from '../apps/desktop/src/server/hostServer';

const seed = Number(process.argv[2] ?? 1);
const port = Number(process.argv[3] ?? 8787);

const decks = [fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, fixtures.WHITE_WEENIE, fixtures.RED_AGGRO];
const config: GameConfig = {
  seed,
  format: 'freeform',
  defs: fixtures.ALL_FIXTURES,
  players: decks.map((deck, seat) => ({ name: `seat ${seat}`, deck, manualAllowed: true })),
};

const host = new Host();
await host.create(config);

const server = await createHostServer(host, { port, seatCount: config.players.length });
console.log(`host ouvindo em ws://<seu-ip-na-lan>:${server.port} — entre com ?seat=0..${config.players.length - 1}`);
