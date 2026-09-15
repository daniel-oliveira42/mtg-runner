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
  createGame,
  project,
  type Action,
  type GameConfig,
  type GameState,
  type PlayerController,
  type Seat,
  type StepResult,
} from '@mtg-runner/engine';
import { DEFAULT_YIELD, parsePolicy, wirePolicy, type YieldPolicy, type YieldPolicyWire } from './autoPass';
import { drive } from './drive';
import type { FromWorker, ViewStep } from './protocol';

export type Sink = (message: FromWorker) => void;

/** JSON-safe Host internals for Durable Object hibernation (ADR-043). */
export interface HostSnapshot {
  state: GameState;
  policies: { seat: Seat; policy: YieldPolicyWire }[];
  passTurnFromTurn: { seat: Seat; turn: number }[];
  defaultFullControl: boolean;
}

export class Host {
  private state: GameState | null = null;
  private bots: Map<Seat, PlayerController>;
  private readonly policies = new Map<Seat, YieldPolicy>();
  /** turn number when passTurn was armed — F6 lasts until a later turn's main 1 */
  private readonly passTurnFromTurn = new Map<Seat, number>();
  private defaultFullControl: boolean;
  private readonly sinks = new Map<Seat | 'god', Sink>();

  constructor(deps: { bots?: Map<Seat, PlayerController>; holdPriority?: boolean } = {}) {
    this.bots = deps.bots ?? new Map();
    this.defaultFullControl = deps.holdPriority ?? false;
  }

  /** Registers a sink for a seat (or 'god'); if a game is already running, sends it the current board right away. */
  connect(viewer: Seat | 'god', sink: Sink): void {
    this.sinks.set(viewer, sink);
    if (this.state) {
      const view = project(this.state, viewer);
      sink({ type: 'view', view, pending: view.pending });
    }
  }

  disconnect(viewer: Seat | 'god'): void {
    this.sinks.delete(viewer);
  }

  setBots(bots: Map<Seat, PlayerController>): void {
    this.bots = bots;
  }

  setPolicy(seat: Seat, policy: YieldPolicy): void {
    this.policies.set(seat, policy);
    if (policy.passTurn) this.passTurnFromTurn.set(seat, this.state?.turn.number ?? 0);
    else this.passTurnFromTurn.delete(seat);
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
      state: this.state,
      policies: [...this.policies.entries()].map(([seat, policy]) => ({ seat, policy: wirePolicy(policy) })),
      passTurnFromTurn: [...this.passTurnFromTurn.entries()].map(([seat, turn]) => ({ seat, turn })),
      defaultFullControl: this.defaultFullControl,
    };
  }

  /** Restore after hibernation; call setBots before or after — sinks stay empty until reconnect. */
  restore(snap: HostSnapshot): void {
    this.state = snap.state;
    this.defaultFullControl = snap.defaultFullControl;
    this.policies.clear();
    for (const { seat, policy } of snap.policies) this.policies.set(seat, parsePolicy(policy));
    this.passTurnFromTurn.clear();
    for (const { seat, turn } of snap.passTurnFromTurn) this.passTurnFromTurn.set(seat, turn);
    this.sinks.clear();
  }

  private policyFor(seat: Seat): YieldPolicy {
    return this.policies.get(seat) ?? { ...DEFAULT_YIELD, fullControl: this.defaultFullControl };
  }

  private clearPassTurn(seat: Seat): void {
    const armed = this.passTurnFromTurn.get(seat);
    const now = this.state?.turn.number ?? 0;
    if (armed === undefined || now <= armed) return;
    const cur = this.policies.get(seat);
    if (cur?.passTurn) this.policies.set(seat, { ...cur, passTurn: false, stops: new Set(cur.stops) });
    this.passTurnFromTurn.delete(seat);
  }

  async create(config: GameConfig): Promise<void> {
    try {
      await this.start(createGame(config));
    } catch (e) {
      this.broadcast({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Like create(), but from an already-built StepResult — lets tests skip pregame steps before wiring up the host. */
  async start(result: StepResult): Promise<void> {
    await this.run(result);
  }

  async submit(action: Action): Promise<void> {
    if (!this.state) return this.broadcast({ type: 'error', message: 'no game' });
    const r = apply(this.state, action);
    if (r.error) return this.broadcast({ type: 'error', message: r.error });
    await this.run(r);
  }

  /** Re-drives the current pending decision — e.g. auto-pass was toggled back on mid-window. */
  async resume(): Promise<void> {
    if (!this.state || this.state.over || !this.state.pending) return;
    await this.run({ steps: [], state: this.state, pending: this.state.pending });
  }

  private async run(start: StepResult): Promise<void> {
    const out = await drive(start, {
      bots: this.bots,
      policyFor: (seat) => this.policyFor(seat),
      clearPassTurn: (seat) => this.clearPassTurn(seat),
    });
    this.state = out.state;
    if (out.error) this.broadcast({ type: 'error', message: out.error });
    for (const [viewer, sink] of this.sinks) {
      const steps: ViewStep[] = out.steps.map((s) => ({ event: s.event, view: project(s.state, viewer) }));
      sink({ type: 'steps', steps, pending: project(out.state, viewer).pending });
    }
    if (out.state.over) this.broadcast({ type: 'over', winner: out.state.over.winner });
  }

  private broadcast(m: FromWorker): void {
    for (const sink of this.sinks.values()) sink(m);
  }
}
