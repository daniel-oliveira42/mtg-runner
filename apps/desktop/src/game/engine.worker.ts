/**
 * Engine Worker: owns the GameState, runs bots, projects views for the human seat.
 * The UI thread only ever sees PlayerViews and DecisionRequests.
 */
import { apply, createGame, project, type GameState, type Seat, type StepResult, type PlayerController } from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';
import type { FromWorker, ToWorker, ViewStep } from './protocol';

let state: GameState | null = null;
let viewer: Seat | 'god' = 0;
const bots = new Map<Seat, PlayerController>();

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

function toViewSteps(r: StepResult): ViewStep[] {
  return r.steps.map((s) => ({ event: s.event, view: project(s.state, viewer) }));
}

/** After every action, let bots act until a human (or nobody) must decide. */
async function drive(r: StepResult): Promise<void> {
  let steps = toViewSteps(r);
  let cur = r;
  while (!cur.state.over && cur.pending && bots.has(cur.pending.seat)) {
    const req = cur.pending;
    const choice = await bots.get(req.seat)!.decide(project(cur.state, req.seat), req);
    cur = apply(cur.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
    if (cur.error) {
      post({ type: 'error', message: `bot ${req.seat}: ${cur.error}` });
      break;
    }
    steps = steps.concat(toViewSteps(cur));
  }
  state = cur.state;
  const pending = cur.pending ? (viewer === 'god' || cur.pending.seat === viewer ? cur.pending : { id: cur.pending.id, seat: cur.pending.seat, kind: cur.pending.kind }) : null;
  post({ type: 'steps', steps, pending });
  if (cur.state.over) post({ type: 'over', winner: cur.state.over.winner });
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'create':
      viewer = m.viewer;
      await drive(createGame(m.config));
      return;
    case 'setViewer':
      viewer = m.viewer;
      if (state) post({ type: 'steps', steps: [], pending: null });
      return;
    case 'bots':
      bots.clear();
      for (const b of m.seats) {
        if (b.profile === 'linear') bots.set(b.seat, new LinearBot(b.seat));
        else if (b.profile === 'random') bots.set(b.seat, new RandomController(b.seed ?? b.seat));
      }
      return;
    case 'apply': {
      if (!state) return post({ type: 'error', message: 'no game' });
      const r = apply(state, m.action);
      if (r.error) return post({ type: 'error', message: r.error });
      await drive(r);
      return;
    }
  }
};
