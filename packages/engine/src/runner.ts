/**
 * A PlayerController is one seat's brain: human UI, linear bot, Horde. The
 * engine does not know which. `runGame` is the headless loop used by tests and
 * by bot-vs-bot simulations; the desktop app drives the same contract from a
 * Worker with the human's choices resolving asynchronously.
 */
import type { GameState } from './state';
import type { DecisionRequest, Choice } from './decisions';
import { apply, createGame, tripRunaway, type GameConfig, type StepResult } from './engine';
import { project, type PlayerView } from './view';
import type { Step } from './ctx';

export interface PlayerController {
  decide(view: PlayerView, request: DecisionRequest): Promise<Choice> | Choice;
}

export interface RunOptions {
  /** safety valve against infinite pass loops — trips `loopBreak` instead of throwing (ADR-052) */
  maxDecisions?: number;
  onStep?: (step: Step) => void;
  onDecision?: (request: DecisionRequest, choice: Choice) => void;
}

export interface RunResult {
  state: GameState;
  decisions: number;
  events: number;
}

export async function runGame(config: GameConfig, controllers: PlayerController[], opts: RunOptions = {}): Promise<RunResult> {
  if (controllers.length !== config.players.length) throw new Error('one controller per player');
  const max = opts.maxDecisions ?? 5000;
  let result: StepResult = createGame(config);
  let decisions = 0;
  let events = 0;
  const consume = (r: StepResult) => {
    events += r.steps.length;
    if (opts.onStep) for (const s of r.steps) opts.onStep(s);
  };
  consume(result);
  while (!result.state.over && result.pending) {
    if (result.pending.kind !== 'loopBreak' && decisions >= max) {
      result = tripRunaway(result.state, 'drive');
      consume(result);
      continue;
    }
    decisions++;
    const req = result.pending;
    const choice = await controllers[req.seat]!.decide(project(result.state, req.seat), req);
    opts.onDecision?.(req, choice);
    result = apply(result.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
    if (result.error) throw new Error(`controller for seat ${req.seat} made an illegal choice: ${result.error}`);
    consume(result);
  }
  return { state: result.state, decisions, events };
}
