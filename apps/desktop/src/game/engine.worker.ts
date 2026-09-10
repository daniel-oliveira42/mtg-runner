/**
 * Engine Worker: owns the GameState, runs bots, projects views for the human seat.
 * The UI thread only ever sees PlayerViews and DecisionRequests.
 */
import {
  apply,
  createGame,
  project,
  type Choice,
  type DecisionRequest,
  type GameState,
  type PlayerController,
  type Seat,
  type StepResult,
} from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';
import { shouldAutoPass } from './autoPass';
import type { FromWorker, Pending, ToWorker, ViewStep } from './protocol';

let state: GameState | null = null;
let viewer: Seat | 'god' = 0;
let holdPriority = false;
const bots = new Map<Seat, PlayerController>();

/** Stops a runaway loop if the engine ever hands back a decision that never advances. */
const MAX_DECISIONS_PER_DRIVE = 2000;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

function toViewSteps(r: StepResult): ViewStep[] {
  return r.steps.map((s) => ({ event: s.event, view: project(s.state, viewer) }));
}

/** A seat nobody automated is a human: only humans get the auto-pass policy. */
const isHuman = (seat: Seat) => !bots.has(seat);

/** What the current viewer may know about the pending decision (see ADR-007). */
function pendingFor(p: DecisionRequest | null): Pending {
  if (!p) return null;
  return viewer === 'god' || p.seat === viewer ? p : { id: p.id, seat: p.seat, kind: p.kind };
}

/** After every action, let bots act (and empty priority windows auto-pass) until a human must decide. */
async function drive(r: StepResult): Promise<void> {
  let steps = toViewSteps(r);
  let cur = r;
  let guard = 0;

  while (!cur.state.over && cur.pending) {
    const req = cur.pending;
    const bot = bots.get(req.seat);

    let choice: Choice;
    if (bot) {
      choice = await bot.decide(project(cur.state, req.seat), req);
    } else if (isHuman(req.seat) && shouldAutoPass(cur.state.turn, cur.state.stack.length, req, { holdPriority })) {
      choice = { kind: 'pass' };
    } else {
      break; // the human has a real decision to take
    }

    if (guard++ >= MAX_DECISIONS_PER_DRIVE) {
      post({ type: 'error', message: `drive: passou de ${MAX_DECISIONS_PER_DRIVE} decisões sem parar` });
      break;
    }

    const next = apply(cur.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
    if (next.error) {
      post({ type: 'error', message: `${bot ? `bot ${req.seat}` : `auto-pass ${req.seat}`}: ${next.error}` });
      break;
    }
    cur = next;
    steps = steps.concat(toViewSteps(cur));
  }

  state = cur.state;
  post({ type: 'steps', steps, pending: pendingFor(cur.pending) });
  if (cur.state.over) post({ type: 'over', winner: cur.state.over.winner });
}

/** Re-drives from the state as it stands (no new action), e.g. after auto-pass was re-enabled. */
function redrive(): Promise<void> | void {
  if (!state || state.over || !state.pending) return;
  return drive({ steps: [], state, pending: state.pending });
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'create':
      viewer = m.viewer;
      try {
        await drive(createGame(m.config));
      } catch (e) {
        post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      }
      return;
    case 'setViewer':
      viewer = m.viewer;
      // reproject the CURRENT state: switching viewer must not blank the board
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
      // turning auto-pass back on may unblock a window we are sitting in
      if (was && !holdPriority) await redrive();
      return;
    }
    case 'apply': {
      if (!state) return post({ type: 'error', message: 'no game' });
      const r = apply(state, m.action);
      if (r.error) return post({ type: 'error', message: r.error });
      await drive(r);
      return;
    }
  }
};
