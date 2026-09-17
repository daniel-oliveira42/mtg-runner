/**
 * The loop that carries the game from one human decision to the next: bots
 * answer their own seats, empty priority windows auto-pass, and everything else
 * stops so a person can choose.
 *
 * It lives outside engine.worker.ts on purpose — no `self`, no postMessage — so
 * the table's flow can be tested headlessly.
 */
import {
  apply,
  project,
  tripRunaway,
  type DecisionRequest,
  type GameEvent,
  type GameState,
  type PlayerController,
  type Seat,
  type StepResult,
} from '@mtg-runner/engine';
import { DEFAULT_YIELD, shouldAutoPass, type YieldPolicy } from './autoPass';

export interface DriveDeps {
  bots: Map<Seat, PlayerController>;
  /**
   * Per-seat yield. When omitted, `holdPriority` is treated as fullControl for
   * every human seat (the old global knob — drive tests still use it).
   */
  policyFor?: (seat: Seat) => YieldPolicy;
  /** @deprecated use policyFor — fullControl for every human seat */
  holdPriority?: boolean;
  /** F6 expires when this seat's own empty-stack main 1 arrives */
  clearPassTurn?: (seat: Seat) => void;
  /** safety valve: a decision that never advances would otherwise spin forever */
  maxDecisions?: number;
}

export interface DriveOutcome {
  state: GameState;
  pending: DecisionRequest | null;
  steps: { event: GameEvent; state: GameState }[];
  /** how many decisions were taken without asking a human */
  taken: number;
  error?: string;
}

export const MAX_DECISIONS_PER_DRIVE = 2000;

export async function drive(start: StepResult, deps: DriveDeps): Promise<DriveOutcome> {
  const max = deps.maxDecisions ?? MAX_DECISIONS_PER_DRIVE;
  const steps = [...start.steps];
  let cur = start;
  let taken = 0;

  while (!cur.state.over && cur.pending) {
    const req = cur.pending;
    const bot = deps.bots.get(req.seat);

    let choice;
    if (bot) {
      choice = await bot.decide(project(cur.state, req.seat), req);
    } else {
      if (
        req.kind === 'priority' &&
        cur.state.stack.length === 0 &&
        cur.state.turn.step === 'main1' &&
        cur.state.turn.active === req.seat
      ) {
        deps.clearPassTurn?.(req.seat);
      }
      const policy = deps.policyFor?.(req.seat) ?? {
        ...DEFAULT_YIELD,
        fullControl: deps.holdPriority ?? false,
      };
      if (shouldAutoPass(cur.state.turn, cur.state.stack.length, req, policy)) {
        choice = { kind: 'pass' as const };
      } else {
        break; // a human has a real decision to take
      }
    }

    if (taken++ >= max) {
      const tripped = tripRunaway(cur.state, 'drive');
      steps.push(...tripped.steps);
      return { state: tripped.state, pending: tripped.pending, steps, taken };
    }

    const next = apply(cur.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
    if (next.error) {
      const who = bot ? `bot ${req.seat}` : `auto-pass ${req.seat}`;
      return { state: cur.state, pending: cur.pending, steps, taken, error: `${who}: ${next.error}` };
    }
    cur = next;
    steps.push(...next.steps);
  }

  return { state: cur.state, pending: cur.pending, steps, taken };
}
