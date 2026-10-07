/**
 * The loop that carries the game from one human decision to the next: bots
 * answer their own seats, empty priority windows auto-pass, and everything else
 * stops so a person can choose.
 *
 * It lives outside any Worker on purpose — no `self`, no postMessage — so the
 * table's flow can be tested headlessly (and run inside a Durable Object).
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
  /** F6 expires when this seat's own empty-stack main 1 arrives, on a later turn than it was armed */
  clearPassTurn?: (seat: Seat, turnNumber: number) => void;
  /** safety valve: a decision that never advances would otherwise spin forever */
  maxDecisions?: number;
  /** Observe states as they happen, before awaiting the next bot decision. */
  onStep?: (state: GameState) => void;
  /** Observe events before the next decision, including the incoming action's events. */
  onEvent?: (event: GameEvent, state: GameState) => void;
  /** Reevaluate temporary destinations before consulting a human's policy. */
  beforePriority?: (state: GameState, seat: Seat) => void;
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
  for (const step of start.steps) {
    deps.onStep?.(step.state);
    deps.onEvent?.(step.event, step.state);
  }
  let cur = start;
  let taken = 0;

  while (!cur.state.over && cur.pending) {
    // ADR-051: during the pregame several seats can each have their own open
    // request; `cur.pending` only ever names ONE of them (the open[0] mirror,
    // ordered from the starting player). A bot sitting behind a still-deciding
    // human in that order must not wait on them — decide any bot's own open
    // request first, whichever seat it belongs to.
    const pregameBotReq = cur.state.turn.number === 0 ? cur.state.open.find((r) => deps.bots.has(r.seat)) : undefined;
    const req = pregameBotReq ?? cur.pending;
    const bot = deps.bots.get(req.seat);

    let choice;
    if (bot) {
      choice = await bot.decide(project(cur.state, req.seat), req);
    } else {
      if (req.kind === 'priority') deps.beforePriority?.(cur.state, req.seat);
      if (
        req.kind === 'priority' &&
        cur.state.stack.length === 0 &&
        cur.state.turn.step === 'main1' &&
        cur.state.turn.active === req.seat
      ) {
        // The turn the DRIVE has reached, not the one the caller started on: a
        // single batch runs a whole round when the other seats are bots, and
        // Host.state is only assigned once that batch returns.
        deps.clearPassTurn?.(req.seat, cur.state.turn.number);
      }
      const policy = deps.policyFor?.(req.seat) ?? {
        ...DEFAULT_YIELD,
        fullControl: deps.holdPriority ?? false,
      };
      if (shouldAutoPass(cur.state.turn, cur.state.stack.at(-1)?.controller ?? null, req, policy)) {
        choice = { kind: 'pass' as const };
      } else {
        break; // a human has a real decision to take
      }
    }

    if (taken++ >= max) {
      const tripped = tripRunaway(cur.state, 'drive');
      steps.push(...tripped.steps);
      for (const step of tripped.steps) deps.onStep?.(step.state);
      return { state: tripped.state, pending: tripped.pending, steps, taken };
    }

    const next = apply(cur.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
    if (next.error) {
      const who = bot ? `bot ${req.seat}` : `auto-pass ${req.seat}`;
      return { state: cur.state, pending: cur.pending, steps, taken, error: `${who}: ${next.error}` };
    }
    cur = next;
    steps.push(...next.steps);
    for (const step of next.steps) {
      deps.onStep?.(step.state);
      deps.onEvent?.(step.event, step.state);
    }
  }

  return { state: cur.state, pending: cur.pending, steps, taken };
}
