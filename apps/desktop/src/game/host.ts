/**
 * Host: owns the GameState and drives it forward, projecting one view per
 * connected seat instead of one. This is the piece a real network host
 * (V1.2, ADR-021) wraps in a transport later — for now every sink is local
 * (engine.worker.ts registers exactly one, for the single UI thread it's
 * attached to).
 *
 * Lives outside engine.worker.ts on purpose, same reasoning as drive.ts: no
 * `self`, no postMessage, testable with plain in-memory sinks. Reuses
 * project()'s own seat/god pending reduction instead of a second copy of it.
 */
import { apply, createGame, project, type Action, type GameConfig, type GameState, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
import { DEFAULT_YIELD, type YieldPolicy } from './autoPass';
import { drive } from './drive';
import type { FromWorker, ViewStep } from './protocol';

export type Sink = (message: FromWorker) => void;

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
