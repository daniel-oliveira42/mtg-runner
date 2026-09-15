/**
 * Messages between the UI thread and the engine Worker / network host.
 * The UI never holds a GameState; it holds PlayerViews (one per step) and the
 * pending decision.
 */
import type { Action, DecisionRequest, GameConfig, GameEvent, PendingSummary, PlayerView, Seat } from '@mtg-runner/engine';
import type { YieldPolicyWire } from './autoPass';

export type ToWorker =
  | { type: 'create'; config: GameConfig; viewer: Seat | 'god' }
  | { type: 'apply'; action: Action }
  | { type: 'setViewer'; viewer: Seat | 'god' }
  /** bots run inside the Worker: which seats are bots and with which profile */
  | { type: 'bots'; seats: { seat: Seat; profile: 'linear' | 'random' | 'horde'; seed?: number }[] }
  /** per-seat yield (see autoPass.ts). Network: host applies it to the claimed seat. */
  | { type: 'options'; policy: YieldPolicyWire }
  /**
   * network.worker.ts only (V1.2 passo 3a): dial a real host over WebSocket
   * instead of running a local game. The URL already carries the seat
   * (`?seat=<n>`, see hostServer.ts) — the host decides everything else
   * (config, bots, what this seat may see), so `create`/`setViewer`/`bots`
   * are meaningless here. `options` is forwarded: yield is per connecting seat.
   */
  | { type: 'connect'; url: string }
  /**
   * Remaining humans ask the host to unstick an away seat. The requester's
   * socket identity is the actor — `seat` here is the TARGET. Host injects
   * pass/concede or installs a bot; the client must not forge `action.seat`.
   */
  | { type: 'awayAct'; seat: Seat; op: AwayOp };

export type AwayOp = 'pass' | 'bot' | 'concede';

export function isAwayAct(msg: unknown): msg is { type: 'awayAct'; seat: Seat; op: AwayOp } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; seat?: unknown; op?: unknown };
  if (m.type !== 'awayAct') return false;
  if (typeof m.seat !== 'number' || !Number.isInteger(m.seat) || m.seat < 0) return false;
  return m.op === 'pass' || m.op === 'bot' || m.op === 'concede';
}

export interface ViewStep {
  event: GameEvent;
  view: PlayerView;
}

export type Pending = DecisionRequest | PendingSummary | null;

export type FromWorker =
  | { type: 'steps'; steps: ViewStep[]; pending: Pending }
  /** the board as it is NOW, discarding anything still queued (viewer changed, new game) */
  | { type: 'view'; view: PlayerView; pending: Pending }
  | { type: 'error'; message: string }
  /**
   * network.worker.ts only (V1.2 passo 4): the socket dropped or never sent
   * anything coherent. Synthetic — Host never emits this over the wire;
   * networkRelay.ts produces it locally from onclose/onerror. Distinct from
   * 'error' (a message DID arrive, just malformed) so the UI can show a clear
   * "desconectado" state instead of a one-off toast.
   */
  | { type: 'disconnected'; reason: string }
  /**
   * Human seats that had a socket and lost it (not bots, not never-joined).
   * Host emits this on connect/disconnect so everyone else can show "ausente".
   * Distinct from `disconnected`, which is the client's own socket dying.
   */
  | { type: 'presence'; away: Seat[] }
  | { type: 'over'; winner: Seat | null };
