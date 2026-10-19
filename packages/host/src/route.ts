/**
 * One WebSocket message from an already-connected seat, parsed and dispatched
 * to `Host` the same way regardless of who's listening. Extracted out of
 * `room.ts` (I0, ADR-056) so the Durable Object and the in-memory test
 * transport (`apps/desktop/test/support/memoryTransport.ts`) share this
 * instead of each carrying its own copy — LAN's `hostServer.ts` used to be
 * the third copy, before it was removed along with the LAN transport itself.
 *
 * Stays free of `@mtg-runner/ai`: a bot controller for `awayAct('bot')` comes
 * in via `hooks.makeBot` instead of importing LinearBot here.
 */
import type { Action, GameConfig, PlayerController, Seat } from '@mtg-runner/engine';
import { isAwayAct, isPing, isRestart, isRestartRespond, isRewindRequest, isRewindRespond, type FromWorker } from './protocol';
import { parsePolicy, type YieldPolicyWire } from './autoPass';
import type { Host } from './host';

function isYieldOptions(msg: unknown): msg is { type: 'options'; policy: YieldPolicyWire } {
  return !!msg && typeof msg === 'object' && (msg as { type?: string }).type === 'options' && 'policy' in msg;
}

export interface SeatRouteHooks {
  /** Builds the bot controller for an `awayAct('bot')` hand-off. */
  makeBot(seat: Seat): PlayerController;
  /** Called right after a bot was installed for `seat` — Room uses this to track `botSeats` and rotate the vacated seat's token; callers that don't need either may omit it. */
  onBotInstalled?(seat: Seat): void;
  /** Config for `restart` with no config of its own — Room always has one; a bare table reuses Host's own `lastConfig` (return undefined). */
  restartConfig?(): GameConfig | undefined;
  /** Reply to THIS connection only — never a broadcast. */
  reply(msg: FromWorker): void;
}

/**
 * Handles one raw message from `seat`'s socket. `raw` is JSON text (or
 * already-decoded text for a binary frame) — 'ping'/'pong' text framing is
 * the caller's concern, same as it was in `hostServer.ts` and stays in
 * `room.ts`, since the platform sometimes answers it before this ever runs.
 *
 * Returns whether `host` may have changed — false for the two purely-reject
 * paths (bad JSON, wrong seat) and a ping, true otherwise — so a caller that persists
 * Host state (room.ts) can skip writing storage on a no-op client error.
 */
export async function routeSeatMessage(host: Host, seat: Seat, raw: string, hooks: SeatRouteHooks): Promise<boolean> {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    hooks.reply({ type: 'error', message: 'invalid JSON' });
    return false;
  }
  if (isYieldOptions(msg)) {
    host.setPolicy(seat, parsePolicy(msg.policy));
    await host.resume();
    return true;
  }
  if (isAwayAct(msg)) {
    const target = msg.seat as Seat;
    if (msg.op === 'bot') {
      await host.awayAct(seat, target, 'bot', hooks.makeBot(target));
      // the host may refuse it (table mode has no bots) — only a bot that took the seat counts
      if (host.hasBot(target)) hooks.onBotInstalled?.(target);
    } else {
      await host.awayAct(seat, target, msg.op);
    }
    return true;
  }
  if (isRewindRequest(msg)) {
    // seat is the connection's, same identity rule as a submitted Action below
    await host.requestRewind(seat, msg.to);
    return true;
  }
  if (isRewindRespond(msg)) {
    await host.respondRewind(seat, msg.id, msg.accept);
    return true;
  }
  if (isPing(msg)) {
    // ephemeral: nothing for the room to persist
    host.ping(seat, msg.target);
    return false;
  }
  if (isRestart(msg)) {
    await host.requestRestart(seat, hooks.restartConfig);
    return true;
  }
  if (isRestartRespond(msg)) {
    await host.respondRestart(seat, msg.id, msg.accept, hooks.restartConfig);
    return true;
  }
  const action = msg as Action;
  const requestId = typeof (msg as { requestId?: unknown }).requestId === 'string' ? (msg as { requestId: string }).requestId : undefined;
  // The identity check: a socket may only ever act as the seat it connected as.
  if (action.seat !== seat) {
    hooks.reply({ type: 'error', message: 'not your seat' });
    if (requestId) hooks.reply({ type: 'actionResult', requestId, ok: false });
    return false;
  }
  const error = await host.submit(action);
  if (requestId) {
    const player = action.type === 'manual.adjustLife' || action.type === 'manual.setLife' ? action.player : undefined;
    const life = player === undefined ? undefined : host.getState()?.players[player]?.life;
    hooks.reply({ type: 'actionResult', requestId, ok: !error, ...(life === undefined ? {} : { life }) });
  }
  return true;
}
