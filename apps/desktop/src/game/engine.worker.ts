/**
 * Engine Worker: owns the GameState, runs bots, projects views for the human seat.
 * The UI thread only ever sees PlayerViews and DecisionRequests.
 *
 * The loop itself lives in drive.ts so it can be tested without a Worker; this
 * file is plumbing: messages in, projected views out.
 */
import {
  apply,
  createGame,
  project,
  type DecisionRequest,
  type GameState,
  type PlayerController,
  type Seat,
  type StepResult,
} from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';
import { drive, type DriveOutcome } from './drive';
import type { FromWorker, Pending, ToWorker, ViewStep } from './protocol';

let state: GameState | null = null;
let viewer: Seat | 'god' = 0;
let holdPriority = false;
const bots = new Map<Seat, PlayerController>();

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

function toViewSteps(steps: DriveOutcome['steps']): ViewStep[] {
  return steps.map((s) => ({ event: s.event, view: project(s.state, viewer) }));
}

/** What the current viewer may know about the pending decision (see ADR-007). */
function pendingFor(p: DecisionRequest | null): Pending {
  if (!p) return null;
  return viewer === 'god' || p.seat === viewer ? p : { id: p.id, seat: p.seat, kind: p.kind };
}

async function run(start: StepResult): Promise<void> {
  const out = await drive(start, { bots, holdPriority });
  state = out.state;
  if (out.error) post({ type: 'error', message: out.error });
  post({ type: 'steps', steps: toViewSteps(out.steps), pending: pendingFor(out.pending) });
  if (out.state.over) post({ type: 'over', winner: out.state.over.winner });
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'create':
      viewer = m.viewer;
      try {
        await run(createGame(m.config));
      } catch (e) {
        post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      }
      return;

    case 'setViewer':
      viewer = m.viewer;
      // Reproject the CURRENT state: switching viewer must not blank the board
      // nor swallow the pending decision.
      if (state) post({ type: 'view', view: project(state, viewer), pending: pendingFor(state.pending) });
      return;

    case 'bots':
      bots.clear();
      for (const b of m.seats) {
        if (b.profile === 'linear') bots.set(b.seat, new LinearBot(b.seat));
        else if (b.profile === 'random') bots.set(b.seat, new RandomController(b.seed ?? b.seat));
      }
      return;

    case 'options': {
      const was = holdPriority;
      holdPriority = m.holdPriority;
      // turning auto-pass back on may unblock the window we are sitting in
      if (was && !holdPriority && state && !state.over && state.pending) {
        await run({ steps: [], state, pending: state.pending });
      }
      return;
    }

    case 'apply': {
      if (!state) return post({ type: 'error', message: 'no game' });
      const r = apply(state, m.action);
      if (r.error) return post({ type: 'error', message: r.error });
      await run(r);
      return;
    }
  }
};
