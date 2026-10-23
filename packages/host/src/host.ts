/**
 * Host: owns the GameState and drives it forward, projecting one view per
 * connected seat. Transport-agnostic (ADR-026 / ADR-043): sinks are local,
 * WebSocket, or Durable Object attachments.
 *
 * No `self`, no postMessage — testable with plain in-memory sinks. Reuses
 * project()'s seat/god pending reduction instead of a second copy of it.
 */
import {
  apply,
  completePregameMigration,
  createGame,
  migrateState,
  project,
  projectEvent,
  type Action,
  type GameConfig,
  type GameEvent,
  type GameState,
  type PlayerController,
  type PlayerView,
  type Seat,
  type StepResult,
} from '@mtg-runner/engine';
import { DEFAULT_YIELD, SKIP_AHEAD_ID_MAX, interruptsSkipAhead, reachedSkipAhead, parsePolicy, wirePolicy, type YieldPolicy, type YieldPolicyWire } from './autoPass';
import { drive } from './drive';
import type { AwayOp, FromWorker, PingTarget, RestartRequest, RewindAnchor, RewindOutcome, ViewStep } from './protocol';
import { applyUndo, diffState, type Patch } from './undoPatches';

export type Sink = (message: FromWorker) => void;

/**
 * `silent` skips the presence fan-out; `rebind` also skips the board catch-up,
 * for a sink whose socket already has it (reattaching after hibernation).
 */
export type ConnectOpts = { silent?: boolean; rebind?: boolean };

/** A seat's pings closer together than this are dropped — a held button or an autoclicker must not flood the table. */
export const PING_THROTTLE_MS = 250;

/** A human seat that has not connected this long after the game started counts as away, so the pregame can't hang on it. */
export const NEVER_JOINED_AWAY_MS = 20_000;

/** These never paint (AnimationQueue collapses them, animationQueue.ts) — skip project() for them too. */
const SILENT_EVENTS = new Set(['priorityPassed', 'stepBegan']);

/** A step the ring never rewinds across: undoing it would bring an eliminated seat back, or reopen a finished game. */
const REWIND_BARRIERS = new Set(['playerLost', 'gameEnded']);

/** Cheap for now — event kind only. The UI already has describeEvent() for display prose. */
function labelFor(event: GameEvent): string {
  return event.type;
}

interface HistoryEntry {
  seq: number;
  /** state just BEFORE this entry's event fired — rewinding here undoes that event and everything after */
  state: GameState;
  label: string;
  /** the seat whose submitted Action started this batch — only the batch's first entry carries it */
  seat?: Seat;
  /** the same seat on every entry of the batch: whose consent undoing this entry needs */
  actor?: Seat;
  /** memo for ringSnapshot(): patches from `from` (the state this entry's event led to) back to `state` */
  undo?: { from: GameState; patches: Patch[]; bytes: number };
}

/**
 * The rewind ring as Durable Object storage keeps it, beside the HostSnapshot
 * and not inside it: one full state is already most of a value's room. Each
 * entry holds only the patches that undo its event, chained back from the
 * snapshot's state (the last entry's undo applies to it; each earlier one to
 * the state the next rebuilt). `version` must match the snapshot's
 * `ringVersion`, so a ring from another moment of the game is never applied.
 */
export interface HostRing {
  version: number;
  entries: { seq: number; label: string; seat?: Seat; actor?: Seat; undo: Patch[] }[];
}

/** A rewind waiting on the humans whose actions it would undo. */
interface RewindRequest {
  id: number;
  by: Seat;
  to: number;
  undone: string[];
  waiting: Set<Seat>;
  accepted: Seat[];
}

/** JSON-safe Host internals for Durable Object hibernation (ADR-043). */
export interface HostSnapshot {
  timing?: PlayerView['timing'];
  state: GameState;
  policies: { seat: Seat; policy: YieldPolicyWire }[];
  passTurnFromTurn: { seat: Seat; turn: number }[];
  defaultFullControl: boolean;
  /** Human seats that have connected at least once — drives `presence.away`. */
  seen?: Seat[];
  /** When each away seat was first seen away, for `presence.since`. */
  awaySince?: { seat: Seat; since: number }[];
  /** Completed identities are retained too, so delayed options cannot rearm them. */
  skipAheadSeen?: { seat: Seat; ids: string[] }[];
  /**
   * The open rewind request, so it can still be answered after the DO slept.
   * Its entry comes back with the ring (HostRing); when the ring did not come
   * back, the first answer or action closes the request as `stale`.
   */
  rewindRequest?: { id: number; by: Seat; to: number; undone: string[]; waiting: Seat[]; accepted: Seat[] };
  nextRewindId?: number;
  restartRequest?: RestartRequest;
  nextRestartId?: number;
  /** Ring `seq`s keep counting after a wake, so an old anchor never names a new entry. */
  nextSeq?: number;
  /** The HostRing written with this snapshot carries the same number. */
  ringVersion?: number;
}

export class Host {
  private timing: PlayerView['timing'];
  private timedTurn = 0;
  private state: GameState | null = null;
  private bots: Map<Seat, PlayerController>;
  private readonly policies = new Map<Seat, YieldPolicy>();
  /** turn number when passTurn was armed — F6 lasts until a later turn's main 1 */
  private readonly passTurnFromTurn = new Map<Seat, number>();
  private readonly skipAheadSeen = new Map<Seat, Set<string>>();
  /**
   * Identities kept per seat, newest last; older ones are forgotten. Only a
   * recent command can still arrive late, and every one a client sends is
   * written into each snapshot, so the set must not grow with the game.
   */
  static readonly SKIP_AHEAD_SEEN_CAP = 256;
  private defaultFullControl: boolean;
  private readonly sinks = new Map<Seat | 'god', Sink>();
  /** Human seats that have held a sink at least once this game. */
  private readonly seen = new Set<Seat>();
  /** away seat → when it was first found away; cleared when it connects again */
  private readonly awaySince = new Map<Seat, number>();
  /** last accepted ping per seat, for PING_THROTTLE_MS */
  private readonly lastPing = new Map<Seat, number>();
  /**
   * Rewind ring (ADR-045), pruned to the current turn plus a hard cap. Full
   * states share memory but not JSON, so storage gets ringSnapshot() — undo
   * patches per entry — instead of these states.
   */
  private history: HistoryEntry[] = [];
  private nextSeq = 0;
  private static readonly HISTORY_CAP = 500;
  /**
   * What ringSnapshot() writes at most, newest entries first; older ones stay
   * undoable in memory but not after a wake. A typical turn is far below it.
   */
  static readonly RING_BYTES_CAP = 1024 * 1024;
  /** Bumped whenever the ring or the state it chains back from changes. */
  private ringVersion = 0;
  /** At most one at a time; any change to the table makes it stale. */
  private rewindRequest: RewindRequest | null = null;
  private nextRewindId = 0;
  private restartRequest: RestartRequest | null = null;
  private nextRestartId = 0;
  private restartConfig?: () => GameConfig | undefined;
  /** Last `create()` config — `restart()` reuses decks and bumps the seed. */
  private lastConfig: GameConfig | null = null;
  /**
   * Serializes every public mutation (ADR-051): the pregame is the first
   * place more than one seat can have a legitimately pending decision at
   * once, so two `submit`s can arrive without either `await`ing the other —
   * `room.ts` can hand the WS server several frames in the same tick.
   * Each public method's body runs behind this chain instead of touching
   * `this.state` directly; an internal call from one locked method to
   * another (e.g. `awayAct` → `resume`) uses the `*Inner` version so it
   * doesn't await its own place in the queue.
   */
  private queue: Promise<void> = Promise.resolve();

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  constructor(deps: { bots?: Map<Seat, PlayerController>; holdPriority?: boolean; restartConfig?: () => GameConfig | undefined } = {}) {
    this.bots = deps.bots ?? new Map();
    this.defaultFullControl = deps.holdPriority ?? false;
    this.restartConfig = deps.restartConfig;
  }

  /** Registers a sink for a seat (or 'god'); if a game is already running, sends it the current board right away. */
  connect(viewer: Seat | 'god', sink: Sink, opts?: ConnectOpts): void {
    this.sinks.set(viewer, sink);
    if (typeof viewer === 'number') {
      this.awaySince.delete(viewer);
      if (!this.bots.has(viewer)) this.seen.add(viewer);
    }
    if (this.state && !opts?.rebind) {
      const view = this.timedView(this.state, viewer);
      sink({ type: 'view', view, pending: view.pending, anchors: this.anchors() });
      for (const [seat, ids] of this.skipAheadSeen) {
        const id = this.policyFor(seat).skipAhead?.id ?? [...ids].at(-1);
        if (id) sink(this.skipAheadStatus(seat, id));
      }
      if (this.rewindRequest) sink(this.rewindPendingMessage(this.rewindRequest));
      if (this.restartRequest) sink({ type: 'restartPending', ...this.restartRequest });
    }
    if (!opts?.silent) this.broadcastPresence();
  }

  disconnect(viewer: Seat | 'god', opts?: ConnectOpts): void {
    this.sinks.delete(viewer);
    if (!opts?.silent) this.broadcastPresence();
    if (!opts?.silent && this.restartRequest) void this.refreshRestart();
  }

  /**
   * Human seats with no sink: the ones that connected earlier and left, and
   * the ones that never connected once NEVER_JOINED_AWAY_MS has passed since
   * the game started — before that they just have not sat down yet. Bots are
   * never away. `since` is when each was first found away (the game start for
   * a seat that never came).
   */
  broadcastPresence(now = Date.now()): void {
    if (!this.state) return;
    const away = this.presence(now);
    this.broadcast({
      type: 'presence',
      away: away.map((a) => a.seat),
      since: Object.fromEntries(away.map((a) => [a.seat, a.since])),
    });
  }

  presence(now = Date.now()): { seat: Seat; since: number }[] {
    if (!this.state) return [];
    const startedAt = this.timing?.tableStartedAt ?? now;
    const away: { seat: Seat; since: number }[] = [];
    for (let i = 0; i < this.state.players.length; i++) {
      const seat = i as Seat;
      if (this.bots.has(seat) || this.sinks.has(seat)) continue;
      const seen = this.seen.has(seat);
      if (!seen && now - startedAt < NEVER_JOINED_AWAY_MS) continue;
      let since = this.awaySince.get(seat);
      if (since === undefined) {
        since = seen ? now : startedAt;
        this.awaySince.set(seat, since);
      }
      away.push({ seat, since });
    }
    return away;
  }

  /**
   * When a seat that never connected turns away, or null if none will. Nothing
   * happens at that moment by itself: the caller wakes up then and calls
   * broadcastPresence (room.ts schedules an alarm).
   */
  presenceDueAt(now = Date.now()): number | null {
    if (!this.state) return null;
    const due = (this.timing?.tableStartedAt ?? now) + NEVER_JOINED_AWAY_MS;
    if (due <= now) return null;
    for (let i = 0; i < this.state.players.length; i++) {
      const seat = i as Seat;
      if (!this.bots.has(seat) && !this.sinks.has(seat) && !this.seen.has(seat)) return due;
    }
    return null;
  }

  private isAway(seat: Seat): boolean {
    return this.presence().some((a) => a.seat === seat);
  }

  hasBot(seat: Seat): boolean {
    return this.bots.has(seat);
  }

  /**
   * Unstick a human who dropped. `from` must still have a sink and, while the
   * game goes on, not be eliminated; `target` must be in `presence.away`.
   * Auto-promotion is still forbidden (ADR-026) — this is a remaining player
   * choosing pass / LinearBot / concede.
   */
  async awayAct(from: Seat, target: Seat, op: AwayOp, bot?: PlayerController): Promise<void> {
    return this.enqueue(() => this.awayActInner(from, target, op, bot));
  }

  private async awayActInner(from: Seat, target: Seat, op: AwayOp, bot?: PlayerController): Promise<void> {
    const err = this.awayActError(from, target, op, bot);
    if (err) {
      this.sinks.get(from)?.({ type: 'error', message: err });
      return;
    }
    if (op === 'bot') {
      const next = new Map(this.bots);
      next.set(target, bot!);
      this.bots = next;
      this.broadcastPresence();
      await this.resumeInner();
      return;
    }
    if (op === 'concede') {
      await this.submitInner({ type: 'concede', seat: target, away: true });
      this.broadcastPresence();
      return;
    }
    // `from` answers for undoing the pass, not the seat that was away.
    // Table mode has no priority to pass: the away active seat's turn goes on instead.
    if (this.state!.play === 'table') {
      await this.submitInner({ type: 'manual.passTurn', seat: target }, from);
      return;
    }
    const pending = this.state!.pending!;
    await this.submitInner({
      type: 'decide',
      seat: target,
      decisionId: pending.id,
      choice: { kind: 'pass' },
    }, from);
  }

  private awayActError(from: Seat, target: Seat, op: AwayOp, bot?: PlayerController): string | null {
    if (!this.state) return 'no game';
    if (from === target) return 'not away';
    if (!this.sinks.has(from)) return 'not your seat';
    // same rule as rewind and restart: an eliminated seat does not act in a game still going on
    if (!this.state.over && this.state.players[from]?.lost) return 'quem saiu da partida não age por quem está ausente';
    if (!this.isAway(target)) return 'not away';
    if (op === 'bot') return this.state.play === 'table' ? 'table mode has no bots' : bot ? null : 'bot controller required';
    if (op === 'concede') return null;
    if (this.state.play === 'table') return this.state.turn.number > 0 && this.state.turn.active === target ? null : 'cannot pass that turn';
    const pending = this.state.pending;
    if (!pending || pending.seat !== target || pending.kind !== 'priority') return 'cannot pass that decision';
    return null;
  }

  setBots(bots: Map<Seat, PlayerController>): void {
    this.bots = bots;
  }

  setPolicy(seat: Seat, policy: YieldPolicy): void {
    const previous = this.policyFor(seat);
    const skip = policy.skipAhead;
    if (skip && !policy.passTurn) {
      const ids = this.skipAheadSeen.get(seat) ?? new Set<string>();
      this.skipAheadSeen.set(seat, ids);
      if (ids.has(skip.id)) {
        this.broadcast(this.skipAheadStatus(seat, skip.id));
        return;
      }
      Host.rememberSkipAhead(ids, skip.id);
      const pending = this.state?.pending;
      if (!pending || pending.kind !== 'priority' || pending.seat !== seat
        || pending.id !== skip.decisionId || this.state?.turn.number !== skip.fromTurn) {
        this.broadcast(this.skipAheadStatus(seat, skip.id));
        return;
      }
    }
    policy = { ...policy, skipAhead: policy.passTurn ? undefined : skip };
    this.policies.set(seat, policy);
    if (previous.skipAhead && previous.skipAhead.id !== policy.skipAhead?.id) {
      this.broadcast(this.skipAheadStatus(seat, previous.skipAhead.id));
    }
    if (policy.skipAhead) this.broadcast(this.skipAheadStatus(seat, policy.skipAhead.id));
    // Only the false→true edge arms F6. Every client setter posts the WHOLE
    // policy, so a stop toggle mid-turn used to re-stamp the arming turn and
    // push expiry past the main 1 that was supposed to end it.
    if (!policy.passTurn) this.passTurnFromTurn.delete(seat);
    else if (!this.passTurnFromTurn.has(seat)) {
      // Prefer the turn the client armed on. `this.state` may already be the
      // next own main 1 when a duplicate options arrives after the first F6
      // drive returned (Strict Mode posts twice; LinearBot is sync).
      this.passTurnFromTurn.set(seat, policy.passTurnFrom ?? this.state?.turn.number ?? 0);
    }
  }

  /** Set order is insertion order: past SKIP_AHEAD_SEEN_CAP the oldest identity goes first. */
  private static rememberSkipAhead(ids: Set<string>, id: string): void {
    ids.add(id);
    for (const old of ids) {
      if (ids.size <= Host.SKIP_AHEAD_SEEN_CAP) return;
      ids.delete(old);
    }
  }

  private skipAheadStatus(seat: Seat, id: string): Extract<FromWorker, { type: 'skipAheadStatus' }> {
    const policy = this.policyFor(seat);
    return { type: 'skipAheadStatus', seat, id, mode: policy.skipAhead?.id === id ? policy.skipAhead.mode : null, holdOnce: policy.holdOnce };
  }

  private finishSkipAhead(seat: Seat, holdOnce = true): void {
    const policy = this.policyFor(seat);
    if (!policy.skipAhead) return;
    const id = policy.skipAhead.id;
    this.policies.set(seat, { ...policy, skipAhead: undefined, holdOnce });
    this.broadcast(this.skipAheadStatus(seat, id));
  }

  private observeSkipAhead(event: GameEvent, state: GameState): void {
    for (const [seat, policy] of this.policies) {
      if (!policy.skipAhead) continue;
      if (state.over || state.players[seat]?.lost) this.finishSkipAhead(seat, false);
      // turnBegan changes active/number before enterStep updates step: its state
      // still says cleanup from the previous turn. Only stepBegan is a boundary.
      else if ((event.type === 'stepBegan' && reachedSkipAhead(state, seat, policy.skipAhead))
        || (policy.skipAhead.mode === 'actionOrEnd' && interruptsSkipAhead(event, seat))) {
        // Passing the current turn restores normal yield at the next turn.
        // A forced hold here parks the human on a bot's upkeep until Space.
        this.finishSkipAhead(seat, policy.skipAhead.mode !== 'nextTurn');
      }
    }
  }

  private anchors(): RewindAnchor[] {
    return this.history.map(({ seq, label, seat }) => (seat === undefined ? { seq, label } : { seq, label, seat }));
  }

  /**
   * Rewind to just before history entry `to` (ADR-045). At once when nobody
   * else's action is in the way; otherwise the affected humans must accept
   * (`rewindPending`), and a refusal, a cancel or any change to the table
   * drops it. An eliminated seat cannot rewind.
   */
  async requestRewind(seat: Seat, to: number): Promise<void> {
    return this.enqueue(() => this.requestRewindInner(seat, to));
  }

  private async requestRewindInner(seat: Seat, to: number): Promise<void> {
    const err = (message: string) => this.sinks.get(seat)?.({ type: 'error', message });
    if (!this.state) return err('no game');
    if (!this.sinks.has(seat)) return;
    if (this.state.players[seat]?.lost) return err('quem saiu da partida não desfaz');
    if (this.rewindRequest) return err('já há um pedido de desfazer esperando resposta');
    const idx = this.history.findIndex((h) => h.seq === to);
    if (idx < 0) return err('fora do alcance — só dentro do turno');
    const waiting = this.affectedBy(seat, idx);
    if (waiting.size === 0) return this.rewindTo(seat, idx);
    const undone = this.history.slice(idx).map((h) => h.label);
    this.rewindRequest = { id: this.nextRewindId++, by: seat, to, undone, waiting, accepted: [] };
    this.broadcast(this.rewindPendingMessage(this.rewindRequest));
  }

  /** An affected seat accepts or refuses request `id`; its requester cancels it with `accept: false`. */
  async respondRewind(seat: Seat, id: number, accept: boolean): Promise<void> {
    return this.enqueue(() => this.respondRewindInner(seat, id, accept));
  }

  private async respondRewindInner(seat: Seat, id: number, accept: boolean): Promise<void> {
    const req = this.rewindRequest;
    if (!this.sinks.has(seat)) return;
    if (!req || req.id !== id) {
      this.sinks.get(seat)?.({ type: 'error', message: 'esse pedido de desfazer não está mais aberto' });
      return;
    }
    if (seat === req.by) {
      if (!accept) this.resolveRewind('cancelled');
      return;
    }
    if (!req.waiting.has(seat)) return;
    if (!accept) return this.resolveRewind('refused', seat);
    req.waiting.delete(seat);
    req.accepted.push(seat);
    if (req.waiting.size > 0) return this.broadcast(this.rewindPendingMessage(req));
    const idx = this.history.findIndex((h) => h.seq === req.to);
    // any change to the table drops the request, so only a wake whose ring did not come back loses the entry
    if (idx < 0) return this.resolveRewind('stale');
    this.resolveRewind('accepted');
    await this.rewindTo(req.by, idx);
  }

  /**
   * Humans whose actions sit at or after history index `idx`, other than
   * `by`: the ones who have to accept. Bots and auto-passes need no one's
   * consent; a seat that never sat at this host (training's scripted
   * opponent) cannot answer, so it is not asked.
   */
  private affectedBy(by: Seat, idx: number): Set<Seat> {
    const seats = new Set<Seat>();
    for (const h of this.history.slice(idx)) {
      const a = h.actor;
      if (a === undefined || a === by || this.bots.has(a) || !this.seen.has(a)) continue;
      if (this.state!.players[a]?.lost) continue;
      seats.add(a);
    }
    return seats;
  }

  private rewindPendingMessage(req: RewindRequest): FromWorker {
    return { type: 'rewindPending', id: req.id, by: req.by, to: req.to, undone: req.undone, waiting: [...req.waiting], accepted: [...req.accepted] };
  }

  private resolveRewind(outcome: RewindOutcome, seat?: Seat): void {
    const req = this.rewindRequest;
    if (!req) return;
    this.rewindRequest = null;
    this.broadcast({ type: 'rewindResolved', id: req.id, by: req.by, outcome, ...(seat === undefined ? {} : { seat }) });
  }

  private async rewindTo(seat: Seat, idx: number): Promise<void> {
    const entry = this.history[idx];
    const to = entry.seq;
    const undone = this.history.slice(idx).map((h) => h.label);
    this.history = this.history.slice(0, idx);
    this.state = entry.state;
    this.ringVersion++;
    this.updateTiming(this.state);
    // the re-drive below is deterministic (same RNG, same bots) and would
    // otherwise auto-pass this seat's own window right back to where it was.
    // F6 beats holdOnce in shouldAutoPass, so rewinding has to disarm it too —
    // "take me back" and "skip ahead" cannot both be live.
    for (const other of this.policies.keys()) this.finishSkipAhead(other);
    this.policies.set(seat, { ...this.policyFor(seat), holdOnce: true, passTurn: false });
    this.passTurnFromTurn.delete(seat);
    this.broadcast({ type: 'rewound', by: seat, to, undone });
    const anchors = this.anchors();
    for (const [viewer, sink] of this.sinks) {
      const view = this.timedView(this.state, viewer);
      sink({ type: 'view', view, pending: view.pending, anchors });
    }
    await this.resumeInner();
  }

  /** @deprecated use setPolicy — kept so older call sites still compile */
  setHoldPriority(holdPriority: boolean): void {
    this.defaultFullControl = holdPriority;
  }

  /** Current authoritative state, or null before create/start. */
  getState(): GameState | null {
    return this.state;
  }

  /** Serialize for Durable Object storage — sinks are not included (reattach on wake). */
  snapshot(): HostSnapshot | null {
    if (!this.state) return null;
    return {
      timing: this.timing,
      state: this.state,
      policies: [...this.policies.entries()].map(([seat, policy]) => ({ seat, policy: wirePolicy(policy) })),
      passTurnFromTurn: [...this.passTurnFromTurn.entries()].map(([seat, turn]) => ({ seat, turn })),
      defaultFullControl: this.defaultFullControl,
      seen: [...this.seen],
      awaySince: [...this.awaySince].map(([seat, since]) => ({ seat, since })),
      skipAheadSeen: [...this.skipAheadSeen].map(([seat, ids]) => ({ seat, ids: [...ids] })),
      ...(this.rewindRequest ? { rewindRequest: { ...this.rewindRequest, waiting: [...this.rewindRequest.waiting] } } : {}),
      nextRewindId: this.nextRewindId,
      ...(this.restartRequest ? { restartRequest: { ...this.restartRequest, waiting: [...this.restartRequest.waiting], accepted: [...this.restartRequest.accepted] } } : {}),
      nextRestartId: this.nextRestartId,
      nextSeq: this.nextSeq,
      ringVersion: this.ringVersion,
    };
  }

  /**
   * The rewind ring for storage, to save with the snapshot() of the same
   * moment. Each entry's patches are worked out once and kept; past
   * RING_BYTES_CAP the oldest entries are left out.
   */
  ringSnapshot(): HostRing | null {
    if (!this.state) return null;
    const entries: HostRing['entries'] = [];
    let bytes = 0;
    for (let i = this.history.length - 1; i >= 0; i--) {
      const h = this.history[i]!;
      const from = this.history[i + 1]?.state ?? this.state;
      if (h.undo?.from !== from) {
        const patches = diffState(from, h.state);
        h.undo = { from, patches, bytes: JSON.stringify(patches).length };
      }
      bytes += h.undo.bytes;
      if (bytes > Host.RING_BYTES_CAP) break;
      entries.push({ seq: h.seq, label: h.label, seat: h.seat, actor: h.actor, undo: h.undo.patches });
    }
    return { version: this.ringVersion, entries: entries.reverse() };
  }

  /**
   * Restore after hibernation; call setBots before or after — sinks stay
   * empty until reconnect. `ring` is the ringSnapshot() saved with `snap`;
   * without it, or from another moment, the ring starts empty.
   */
  restore(snap: HostSnapshot, ring?: HostRing | null): void {
    // ADR-051: a snapshot saved before simultaneous pregame may lack `open`/
    // `firstPlayer` entirely, or hold the old one-seat-at-a-time `mulligan`
    // shape — normalize it, then deal in any alive seat the old order never
    // got to, before anything else (project, drive) ever looks at it.
    this.state = completePregameMigration(migrateState(snap.state));
    this.timing = snap.timing ? { ...snap.timing } : undefined;
    this.timedTurn = this.state.turn.number;
    this.updateTiming(this.state);
    this.defaultFullControl = snap.defaultFullControl;
    this.policies.clear();
    for (const { seat, policy } of snap.policies) this.policies.set(seat, parsePolicy(policy));
    this.skipAheadSeen.clear();
    // A snapshot from before the caps may carry more, and longer, identities than a client can send now.
    for (const { seat, ids } of snap.skipAheadSeen ?? []) {
      this.skipAheadSeen.set(seat, new Set(ids.filter((id) => id.length <= SKIP_AHEAD_ID_MAX).slice(-Host.SKIP_AHEAD_SEEN_CAP)));
    }
    for (const [seat, policy] of this.policies) {
      if (!policy.skipAhead) continue;
      const ids = this.skipAheadSeen.get(seat) ?? new Set<string>();
      Host.rememberSkipAhead(ids, policy.skipAhead.id);
      this.skipAheadSeen.set(seat, ids);
    }
    this.passTurnFromTurn.clear();
    for (const { seat, turn } of snap.passTurnFromTurn) this.passTurnFromTurn.set(seat, turn);
    this.sinks.clear();
    this.seen.clear();
    for (const seat of snap.seen ?? []) this.seen.add(seat);
    this.awaySince.clear();
    for (const { seat, since } of snap.awaySince ?? []) this.awaySince.set(seat, since);
    this.nextSeq = snap.nextSeq ?? 0;
    this.ringVersion = snap.ringVersion ?? 0;
    this.history = ring && snap.ringVersion !== undefined && ring.version === snap.ringVersion
      ? Host.rebuildRing(snap.state, ring)
      : [];
    const req = snap.rewindRequest;
    this.rewindRequest = req ? { ...req, waiting: new Set(req.waiting), accepted: [...req.accepted] } : null;
    this.nextRewindId = snap.nextRewindId ?? 0;
    this.restartRequest = snap.restartRequest ? { ...snap.restartRequest, waiting: [...snap.restartRequest.waiting], accepted: [...snap.restartRequest.accepted] } : null;
    this.nextRestartId = snap.nextRestartId ?? 0;
  }

  /**
   * Walks the undo patches back from the stored state — the one they were
   * worked out against, before any migration — and migrates each rebuilt
   * state the same way. Patches that no longer apply mean an empty ring, not
   * a broken table.
   */
  private static rebuildRing(stored: GameState, ring: HostRing): HistoryEntry[] {
    const history: HistoryEntry[] = [];
    let state = stored;
    try {
      for (let i = ring.entries.length - 1; i >= 0; i--) {
        const { seq, label, seat, actor, undo } = ring.entries[i]!;
        state = applyUndo(state, undo);
        history.push({ seq, label, seat, actor, state: migrateState(state) });
      }
    } catch {
      return [];
    }
    return history.reverse();
  }

  private policyFor(seat: Seat): YieldPolicy {
    return this.policies.get(seat) ?? { ...DEFAULT_YIELD, fullControl: this.defaultFullControl };
  }

  /**
   * `now` comes from the drive, never from `this.state`: that field is only
   * assigned once a whole batch returns, and with bots in the other seats one
   * batch runs from this seat's main 1 all the way back around to the next one.
   * Reading the stale turn number left F6 armed through the turn it was meant
   * to expire on, which auto-passed that entire turn down to the cleanup discard.
   */
  private clearPassTurn(seat: Seat, now: number): void {
    const armed = this.passTurnFromTurn.get(seat);
    if (armed === undefined || now <= armed) return;
    const cur = this.policies.get(seat);
    if (cur?.passTurn) this.policies.set(seat, { ...cur, passTurn: false, stops: new Set(cur.stops) });
    this.passTurnFromTurn.delete(seat);
  }

  async create(config: GameConfig): Promise<void> {
    return this.enqueue(() => this.createInner(config));
  }

  private async createInner(config: GameConfig): Promise<void> {
    this.lastConfig = config;
    this.resetGameBookkeeping();
    try {
      await this.startInner(createGame(config));
    } catch (e) {
      this.broadcast({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Network entry point: only connected, non-eliminated human seats must agree. */
  async requestRestart(by: Seat, config?: () => GameConfig | undefined): Promise<void> {
    return this.enqueue(async () => {
      if (!this.state || !this.sinks.has(by) || !this.state.players[by]) return;
      if (!this.state.over && this.state.players[by].lost) {
        this.sinks.get(by)?.({ type: 'error', message: 'quem saiu da partida não reinicia' });
        return;
      }
      if (this.restartRequest) {
        this.sinks.get(by)?.({ type: 'error', message: 'já há um pedido de reinício esperando resposta' });
        return;
      }
      if (config) this.restartConfig = config;
      const waiting = this.state.players.map((_, i) => i as Seat).filter((s) => s !== by && this.canVoteRestart(s));
      if (waiting.length === 0) return this.restartInner(by, this.restartConfig?.());
      this.restartRequest = { id: this.nextRestartId++, by, waiting, accepted: [] };
      this.broadcast({ type: 'restartPending', ...this.restartRequest });
    });
  }

  async respondRestart(seat: Seat, id: number, accept: boolean, config?: () => GameConfig | undefined): Promise<void> {
    return this.enqueue(async () => {
      if (!this.sinks.has(seat)) return;
      if (config) this.restartConfig = config;
      const req = this.restartRequest;
      if (!req || req.id !== id) {
        this.sinks.get(seat)?.({ type: 'error', message: 'esse pedido de reinício não está mais aberto' });
        return;
      }
      if (seat === req.by) {
        if (!accept) this.resolveRestart('cancelled');
        return;
      }
      if (!req.waiting.includes(seat) || !this.canVoteRestart(seat)) return;
      if (!accept) return this.resolveRestart('refused', seat);
      req.waiting = req.waiting.filter((s) => s !== seat);
      req.accepted = [...req.accepted, seat];
      await this.refreshRestartInner();
    });
  }

  private canVoteRestart(seat: Seat): boolean {
    return !!this.state?.players[seat] && !this.state.players[seat].lost && !this.bots.has(seat) && this.sinks.has(seat);
  }

  /** Called after rebuilding sinks on a Durable Object wake or socket close. */
  async refreshRestart(): Promise<void> {
    return this.enqueue(() => this.refreshRestartInner());
  }

  private async refreshRestartInner(): Promise<void> {
    const req = this.restartRequest;
    if (!req) return;
    req.waiting = req.waiting.filter((seat) => this.canVoteRestart(seat));
    if (req.waiting.length) return this.broadcast({ type: 'restartPending', ...req });
    const next = this.restartConfig?.() ?? this.bumpedConfig();
    if (!next) return this.resolveRestart('stale');
    this.resolveRestart('accepted');
    this.broadcast({ type: 'restarted', by: req.by });
    await this.createInner(next);
  }

  private resolveRestart(outcome: RewindOutcome, seat?: Seat): void {
    const req = this.restartRequest;
    if (!req) return;
    this.restartRequest = null;
    this.broadcast({ type: 'restartResolved', id: req.id, by: req.by, outcome, ...(seat === undefined ? {} : { seat }) });
  }

  /**
   * The last create's config with the seed bumped. One dealt from `entropy`
   * would deal the same game again, so it goes on from where the last game left
   * its RNG — a state no seat sees — and with no game to go on from there is none.
   */
  private bumpedConfig(): GameConfig | null {
    const last = this.lastConfig;
    if (!last) return null;
    const next = { ...last, seed: (last.seed + 1) >>> 0 };
    if (!last.entropy) return next;
    return this.state ? { ...next, entropy: [...this.state.rng.s] } : null;
  }

  /**
   * Trusted local operation; network messages must use requestRestart/respondRestart.
   * Fresh game, same table: keep sinks/bots/yield prefs, drop history and F6.
   * `config` wins when the room rebuilt it (new seed); otherwise bump the last
   * create's seed. Everyone hears `restarted`; an eliminated seat cannot
   * restart a game still going on.
   */
  async restart(by: Seat, config?: GameConfig): Promise<void> {
    return this.enqueue(() => this.restartInner(by, config));
  }

  private async restartInner(by: Seat, config?: GameConfig): Promise<void> {
    if (!this.sinks.has(by)) return;
    // same rule as rewind: an eliminated seat does not restart a game still going on
    if (this.state && !this.state.over && this.state.players[by]?.lost) {
      this.sinks.get(by)?.({ type: 'error', message: 'quem saiu da partida não reinicia' });
      return;
    }
    const next = config ?? this.bumpedConfig();
    if (!next) {
      this.sinks.get(by)?.({ type: 'error', message: 'no game to restart' });
      return;
    }
    this.broadcast({ type: 'restarted', by });
    await this.createInner(next);
  }

  /**
   * Point something out to everyone. Not queued behind `enqueue`: it never
   * touches the game, so it must not wait for a bot's drive to finish.
   * Returns whether it went out.
   */
  ping(from: Seat, target: PingTarget, now = Date.now()): boolean {
    if (!this.state || !this.sinks.has(from)) return false;
    const seats = this.state.players.length;
    const seat = target.kind === 'object' ? target.owner?.seat : target.seat;
    if (seat !== undefined && seat >= seats) return false;
    const last = this.lastPing.get(from);
    if (last !== undefined && now - last < PING_THROTTLE_MS) return false;
    this.lastPing.set(from, now);
    this.broadcast({ type: 'pinged', by: from, target, at: now });
    return true;
  }

  private resetGameBookkeeping(): void {
    this.resolveRestart('stale');
    this.resolveRewind('stale');
    this.history = [];
    this.nextSeq = 0;
    this.ringVersion++;
    this.passTurnFromTurn.clear();
    for (const [seat, policy] of this.policies) {
      this.finishSkipAhead(seat, false);
      if (!policy.passTurn && !policy.holdOnce) continue;
      this.policies.set(seat, { ...policy, passTurn: false, holdOnce: false, skipAhead: undefined, stops: new Set(policy.stops) });
    }
  }

  /** Like create(), but from an already-built StepResult — lets tests skip pregame steps before wiring up the host. */
  async start(result: StepResult): Promise<void> {
    return this.enqueue(() => this.startInner(result));
  }

  private async startInner(result: StepResult): Promise<void> {
    this.timing = undefined;
    this.timedTurn = 0;
    // a seat that never came is away since this game's start, not the last one's
    for (const seat of [...this.awaySince.keys()]) if (!this.seen.has(seat)) this.awaySince.delete(seat);
    this.updateTiming(result.steps[0]?.state ?? result.state);
    // a new game: `this.state` may still hold the previous one (restart), whose ids mean nothing here
    await this.run(result, undefined, null);
  }

  private updateTiming(state: GameState): NonNullable<PlayerView['timing']> {
    const now = Date.now();
    const timing = this.timing ?? { tableStartedAt: now, turnStartedAt: null, endedAt: null };
    const playerElapsedMs = [...(timing.playerElapsedMs ?? state.players.map(() => 0))];
    const changedTurn = state.turn.number !== this.timedTurn
      || (timing.turnSeat != null && timing.turnSeat !== state.turn.active);
    if (changedTurn && timing.turnStartedAt !== null && timing.turnSeat != null) {
      playerElapsedMs[timing.turnSeat] = (playerElapsedMs[timing.turnSeat] ?? 0)
        + Math.max(0, (timing.endedAt ?? now) - timing.turnStartedAt);
    }
    this.timing = {
      ...timing,
      playerElapsedMs,
      turnSeat: state.turn.number > 0 ? state.turn.active : null,
      turnStartedAt: state.turn.number > 0
        ? (changedTurn || timing.turnStartedAt === null ? now : timing.turnStartedAt)
        : null,
      endedAt: state.over ? (timing.endedAt ?? now) : null,
    };
    this.timedTurn = state.turn.number;
    return this.timing;
  }

  private timedView(state: GameState, viewer: Seat | 'god', timing = this.timing): PlayerView {
    return { ...project(state, viewer), timing };
  }

  async submit(action: Action): Promise<string | null> {
    return this.enqueue(() => this.submitInner(action));
  }

  /** `actor` answers for undoing this action: the seat in it, unless someone acted on an away seat's behalf. */
  private async submitInner(action: Action, actor: Seat = action.seat): Promise<string | null> {
    // A refused action is news only to whoever sent it. The local worker has a
    // single sink that may be viewing another seat (god view): it still hears.
    const refuse = (message: string) => {
      const sink = this.sinks.get(actor);
      if (sink) sink({ type: 'error', message });
      else this.broadcast({ type: 'error', message });
      return message;
    };
    if (!this.state) return refuse('no game');
    const r = apply(this.state, action);
    if (r.error) {
      // A pass (F6, double Space, animation-lagged click) that names a window
      // the host already auto-passed. Not a table error — the game moved on.
      if (r.error === 'stale decision') return r.error;
      return refuse(r.error);
    }
    // Target/order/payment decisions can precede the priority we promised to
    // hold (e.g. end-step triggers). Only answering priority consumes that hold.
    if (action.type === 'decide' && this.state.pending?.kind === 'priority') this.clearHoldOnce(action.seat);
    await this.run(r, actor);
    return null;
  }

  private clearHoldOnce(seat: Seat): void {
    const cur = this.policies.get(seat);
    if (cur?.holdOnce) this.policies.set(seat, { ...cur, holdOnce: false });
  }

  /** Re-drives the current pending decision — e.g. auto-pass was toggled back on mid-window. */
  async resume(): Promise<void> {
    return this.enqueue(() => this.resumeInner());
  }

  private async resumeInner(): Promise<void> {
    if (!this.state || this.state.over || !this.state.pending) return;
    await this.run({ steps: [], state: this.state, pending: this.state.pending });
  }

  /**
   * `actorSeat` is whoever submitted the Action that started this batch — only
   * the batch's FIRST history entry gets tagged with it. That entry is exactly
   * "state right before this seat's decision fired," which is what a Ctrl+Z
   * ("undo my last decision") wants; the auto-passed filler after it is not
   * anyone's decision to undo individually (ADR-045).
   *
   * `before` is the state the batch starts from — null for a new game, where
   * nothing earlier belongs to it.
   */
  private async run(start: StepResult, actorSeat?: Seat, before: GameState | null = this.state): Promise<void> {
    const stepTimings: NonNullable<PlayerView['timing']>[] = [];
    const out = await drive(start, {
      bots: this.bots,
      policyFor: (seat) => this.policyFor(seat),
      clearPassTurn: (seat, turnNumber) => this.clearPassTurn(seat, turnNumber),
      beforePriority: (state, seat) => {
        const skip = this.policyFor(seat).skipAhead;
        if (skip && reachedSkipAhead(state, seat, skip)) this.finishSkipAhead(seat, skip.mode !== 'nextTurn');
      },
      onEvent: (event, state) => this.observeSkipAhead(event, state),
      onStep: (state) => { stepTimings.push(this.updateTiming(state)); },
    });

    // History entry i stores the state just BEFORE out.steps[i] fired — the
    // off-by-one that lets rewind land you back at your own priority window
    // instead of replaying straight past it (ADR-045).
    const startSeq = this.nextSeq;
    let prev = before ?? start.state;
    let barrier: number | null = null;
    // the state each step fired from, for projectEvent's "where it left" check
    const befores = out.steps.map((_, i) => (i === 0 ? before : out.steps[i - 1]!.state));
    out.steps.forEach((step, i) => {
      // ADR-051: nothing from the pregame (roll or mulligan) goes in the ring
      // — several seats can each have their own open request there, so
      // rewinding into it would undo a decision that isn't the rewinder's,
      // and replaying with a different click order would re-spend the RNG
      // (re-roll the d20, redraw a mulliganed hand) instead of reproducing
      // what happened. `seq` still advances for every step regardless, so a
      // later (turn ≥ 1) entry's `seq` never collides with one already sent.
      if (prev.turn.number > 0) {
        this.history.push({ seq: this.nextSeq, state: prev, label: labelFor(step.event), seat: i === 0 ? actorSeat : undefined, actor: actorSeat });
      }
      if (REWIND_BARRIERS.has(step.event.type)) barrier = this.nextSeq;
      this.nextSeq++;
      prev = step.state;
    });
    // nothing at or before a loss or the end of the game can be undone
    if (barrier !== null) this.history = this.history.filter((h) => h.seq > barrier!);
    // the table changed under a pending request: what it would undo is not what was asked
    if (out.steps.length > 0) this.resolveRewind('stale');
    const turnNumber = out.state.turn.number;
    while (this.history.length && this.history[0].state.turn.number < turnNumber) this.history.shift();
    while (this.history.length > Host.HISTORY_CAP) this.history.shift();

    this.state = out.state;
    this.ringVersion++;
    if (out.error) this.broadcast({ type: 'error', message: out.error });
    const anchors = this.anchors();
    // All seats share the timestamps captured as the drive advanced.
    this.updateTiming(out.state);
    for (const [viewer, sink] of this.sinks) {
      const view = this.timedView(out.state, viewer);
      const steps: ViewStep[] = out.steps.map((s, i) => ({
        event: projectEvent(s.event, viewer, befores[i] ?? null, s.state),
        seq: startSeq + i,
        // priorityPassed/stepBegan never paint (AnimationQueue collapses them);
        // projecting a full PlayerView for each was the expensive part of a
        // yield burst, not the history ring (see ADR-045's perf note)
        view: SILENT_EVENTS.has(s.event.type) ? undefined : this.timedView(s.state, viewer, stepTimings[i]),
      }));
      sink({ type: 'steps', steps, pending: view.pending, anchors, view });
    }
    if (out.state.over) this.broadcast({ type: 'over', winner: out.state.over.winner });
    await this.refreshRestartInner();
  }

  private broadcast(m: FromWorker): void {
    for (const sink of this.sinks.values()) sink(m);
  }
}
