/**
 * Messages between the UI thread and the engine Worker / network host.
 * The UI never holds a GameState; it holds PlayerViews (one per step) and the
 * pending decision.
 */
import type { Action, DecisionRequest, GameConfig, GameEvent, ObjectId, PendingSummary, PlayerView, Seat } from '@mtg-runner/engine';
import type { SkipAheadMode, YieldPolicyWire } from './autoPass';

export type ToWorker =
  | { type: 'create'; config: GameConfig; viewer: Seat | 'god' }
  | { type: 'apply'; action: Action; requestId?: string }
  | { type: 'setViewer'; viewer: Seat | 'god' }
  /** bots run inside the Worker: which seats are bots and with which profile */
  | { type: 'bots'; seats: { seat: Seat; profile: 'linear' | 'random' | 'horde'; seed?: number }[] }
  /**
   * per-seat yield (see autoPass.ts). `seat` is only read by the local Worker,
   * where the viewer may be 'god' and is not the seat being played. Network:
   * the host ignores it and applies the policy to the claimed seat.
   */
  | { type: 'options'; policy: YieldPolicyWire; seat?: Seat }
  /**
   * Ask to rewind the table to just before history entry `to` (ADR-045). The
   * seat is the connection's, never the payload's — same rule as `awayAct`.
   * When every entry from `to` on is the requester's own (or a bot's, or
   * nobody's), it happens at once and the table hears `rewound`; otherwise the
   * humans whose actions it would undo must accept first (`rewindPending`).
   */
  | { type: 'rewindRequest'; to: number }
  /**
   * Answer the pending request `id`: an affected seat accepts or refuses it,
   * and the requester cancels it with `accept: false`.
   */
  | { type: 'rewindRespond'; id: number; accept: boolean }
  /**
   * Start a fresh game on the same table (same decks, new seed). Network only:
   * the host owns the config, the seat is the connection's. Solo remounts the
   * Worker instead. Connected, non-eliminated humans must accept before `restarted`; an
   * eliminated seat cannot restart a game still going on.
   */
  | { type: 'restart' }
  | { type: 'restartRespond'; id: number; accept: boolean }
  /**
   * network.worker.ts only (V1.2 passo 3a): dial a real host over WebSocket
   * instead of running a local game. The URL already carries the seat
   * (`?seat=<n>`, see apps/edge/src/room.ts) — the host decides everything
   * else (config, bots, what this seat may see), so `create`/`setViewer`/
   * `bots` are meaningless here. `options` is forwarded: yield is per
   * connecting seat.
   */
  | { type: 'connect'; url: string }
  /**
   * Remaining humans ask the host to unstick an away seat. The requester's
   * socket identity is the actor — `seat` here is the TARGET. Host injects
   * pass/concede or installs a bot; the client must not forge `action.seat`.
   */
  | { type: 'awayAct'; seat: Seat; op: AwayOp }
  /**
   * Point something out to the whole table (middle click). Ephemeral: never
   * reaches the engine, the history or the snapshot. The seat is the
   * connection's, same rule as `rewind`.
   */
  | { type: 'ping'; target: PingTarget };

export type AwayOp = 'pass' | 'bot' | 'concede';

/** Piles a ping can point at — the ones the table draws per seat. */
export type PingZone = 'hand' | 'library' | 'graveyard' | 'exile' | 'command';
const PING_ZONES: ReadonlySet<string> = new Set<PingZone>(['hand', 'library', 'graveyard', 'exile', 'command']);

/**
 * What a ping points at. Only game things, never a screen position: every
 * client lays the seats out around itself, so a point would land elsewhere.
 * `owner` is where an object sits for those who cannot see it (a card in the
 * pinger's hand) — the receiver falls back to that pile.
 */
export type PingTarget =
  | { kind: 'object'; objectId: ObjectId; owner?: { seat: Seat; zone: PingZone } }
  | { kind: 'player'; seat: Seat }
  | { kind: 'zone'; seat: Seat; zone: PingZone };

function isIndex(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

export function isPingTarget(t: unknown): t is PingTarget {
  if (!t || typeof t !== 'object') return false;
  const m = t as { kind?: unknown; objectId?: unknown; seat?: unknown; zone?: unknown; owner?: unknown };
  if (m.kind === 'object') {
    if (!isIndex(m.objectId)) return false;
    if (m.owner === undefined) return true;
    const o = m.owner as { seat?: unknown; zone?: unknown } | null;
    return !!o && typeof o === 'object' && isIndex(o.seat) && typeof o.zone === 'string' && PING_ZONES.has(o.zone);
  }
  if (m.kind === 'player') return isIndex(m.seat);
  if (m.kind === 'zone') return isIndex(m.seat) && typeof m.zone === 'string' && PING_ZONES.has(m.zone);
  return false;
}

export function isPing(msg: unknown): msg is { type: 'ping'; target: PingTarget } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; target?: unknown };
  return m.type === 'ping' && isPingTarget(m.target);
}

export function isAwayAct(msg: unknown): msg is { type: 'awayAct'; seat: Seat; op: AwayOp } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; seat?: unknown; op?: unknown };
  if (m.type !== 'awayAct') return false;
  if (typeof m.seat !== 'number' || !Number.isInteger(m.seat) || m.seat < 0) return false;
  return m.op === 'pass' || m.op === 'bot' || m.op === 'concede';
}

export function isRewindRequest(msg: unknown): msg is { type: 'rewindRequest'; to: number } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; to?: unknown };
  return m.type === 'rewindRequest' && isIndex(m.to);
}

export function isRewindRespond(msg: unknown): msg is { type: 'rewindRespond'; id: number; accept: boolean } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; id?: unknown; accept?: unknown };
  return m.type === 'rewindRespond' && isIndex(m.id) && typeof m.accept === 'boolean';
}

export function isRestart(msg: unknown): msg is { type: 'restart' } {
  return !!msg && typeof msg === 'object' && (msg as { type?: unknown }).type === 'restart';
}

export function isRestartRespond(msg: unknown): msg is { type: 'restartRespond'; id: number; accept: boolean } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; id?: unknown; accept?: unknown };
  return m.type === 'restartRespond' && isIndex(m.id) && typeof m.accept === 'boolean';
}

export interface RestartRequest {
  id: number;
  by: Seat;
  waiting: Seat[];
  accepted: Seat[];
}

export interface ViewStep {
  event: GameEvent;
  /**
   * Absent for an event the table does not paint (`priorityPassed`,
   * `stepBegan`): the host skips `project()` for those, and the queue keeps the
   * view it already has. With ADR-045 yielding through whole stacks, these are
   * most of the events in a burst — projecting them was the expensive loop.
   */
  view?: PlayerView;
  /** history anchor: where `rewind` goes to land just BEFORE this event */
  seq: number;
}

/** A point this turn the table can be rewound to (ADR-045). */
export interface RewindAnchor {
  seq: number;
  label: string;
  /** the seat whose submitted action produced this point, when it was a human/bot decision */
  seat?: Seat;
}

export type Pending = DecisionRequest | PendingSummary | null;

export type RewindOutcome = 'accepted' | 'refused' | 'cancelled' | 'stale';

export type FromWorker =
  | { type: 'actionResult'; requestId: string; ok: boolean; life?: number }
  | { type: 'skipAheadStatus'; seat: Seat; id: string; mode: SkipAheadMode | null; holdOnce: boolean }
  | {
      type: 'steps';
      steps: ViewStep[];
      pending: Pending;
      anchors: RewindAnchor[];
      /**
       * Board after this burst. The queue paints per-step views while events
       * animate, then adopts this on drain — `stepBegan` is silent and does
       * not carry a view, so without it PhaseBar stays on the last painted
       * step (draw/combat) while pending is already main/end/discard.
       */
      view: PlayerView;
      /** each view's `defs` holds only definitions this connection had not been sent (wireDelta.ts) */
      defsDelta?: true;
    }
  /** the board as it is NOW, discarding anything still queued (viewer changed, new game, rewind) */
  | { type: 'view'; view: PlayerView; pending: Pending; anchors: RewindAnchor[] }
  /**
   * A seat rewound the table (ADR-045). Everyone gets it, with what was undone,
   * whether it went through at once or after the affected seats accepted.
   */
  | { type: 'rewound'; by: Seat; to: number; undone: string[] }
  /**
   * A rewind that would undo other humans' actions is waiting on them. Sent to
   * everyone when it opens and again after each acceptance, and to a seat that
   * connects while it is open. `waiting` still has to answer; `accepted` did.
   */
  | { type: 'rewindPending'; id: number; by: Seat; to: number; undone: string[]; waiting: Seat[]; accepted: Seat[] }
  /**
   * The pending request `id` is over. `accepted`: everyone agreed, and a
   * `rewound` follows. `refused`: `seat` said no. `cancelled`: the requester
   * gave up. `stale`: the table changed before everyone answered.
   */
  | { type: 'rewindResolved'; id: number; by: Seat; outcome: RewindOutcome; seat?: Seat }
  /**
   * A seat started a fresh game on this table (same decks, new seed). Everyone
   * gets it, then a `steps` burst of the new deal — the client drops the old
   * queue on this message the same way rewind drops it on `view`.
   */
  | { type: 'restarted'; by: Seat }
  | ({ type: 'restartPending' } & RestartRequest)
  | { type: 'restartResolved'; id: number; by: Seat; outcome: RewindOutcome; seat?: Seat }
  /** A seat pointed something out (`ping`). Everyone gets it, the pinger included. */
  | { type: 'pinged'; by: Seat; target: PingTarget; at: number }
  | { type: 'error'; message: string }
  /**
   * network.worker.ts only (V1.2 passo 4): the socket dropped or never sent
   * anything coherent. Synthetic — Host never emits this over the wire;
   * networkRelay.ts produces it locally from onclose/onerror. Distinct from
   * 'error' (a message DID arrive, just malformed) so the UI can show a clear
   * "desconectado" state instead of a one-off toast.
   *
   * `retrying` (I4, ADR-050): the relay is auto-reconnecting with backoff — the
   * DO can come back (a Worker deploy) with the game state intact, so this
   * isn't necessarily the dead end `disconnectReason`
   * alone used to mean. `retrying: false` (or absent) is that dead end: a
   * terminal close, or backoff exhausted — the table falls back to the manual
   * "Reconectar" button.
   */
  | { type: 'disconnected'; reason: string; retrying?: boolean; attempt?: number; nextAttemptInMs?: number }
  /**
   * Human seats with no socket: ones that had one and lost it, and ones that
   * never connected NEVER_JOINED_AWAY_MS after the game started (not bots).
   * Host emits this on connect/disconnect so everyone else can show "ausente";
   * `since[seat]` is the host's epoch ms for when that seat went away.
   * Distinct from `disconnected`, which is the client's own socket dying.
   */
  | { type: 'presence'; away: Seat[]; since: Partial<Record<Seat, number>> }
  /**
   * The room (not the Host) sends this when someone took `seat` over from
   * another device through the invite: the seat's token was rotated and its
   * old socket closed with 4409. Everyone but that seat hears it.
   */
  | { type: 'seatReclaimed'; seat: Seat }
  /**
   * The room (not the Host): `by` took the finished game back to the waiting
   * room ("Próxima partida"). Every game socket gets it, then closes with 4410.
   * `roomId` and `lobbyToken` are what the client needs to open that waiting
   * room — a seat that joined by a seat link never had the lobby token.
   */
  | { type: 'nextGame'; by: Seat; roomId: string; lobbyToken: string }
  | { type: 'over'; winner: Seat | null };
