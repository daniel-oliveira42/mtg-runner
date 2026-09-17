/**
 * Hard caps and `kind: 'loopBreak'` (ADR-052): a runaway apply stops growing
 * and asks the table to declare a draw or a winner. It does not throw, and
 * `declareLoop` is refused until the load is already high.
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  fixtures,
  MAX_STACK,
  tripRunaway,
  type GameState,
} from '@mtg-runner/engine';
import { atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const { deck, FOREST, PLAINS, TEST_CHORUS } = fixtures;

const DEFS = fixtures.ALL_FIXTURES;
function game(): GameState {
  const r = start(twoPlayerConfig(deck([[TEST_CHORUS, 40]]), deck([[FOREST, 20], [PLAINS, 20]]), { defs: DEFS }));
  return passUntil(r.state, atStep(0, 'main1'));
}

function orderIfAsked(s: GameState): GameState {
  if (s.pending?.kind !== 'order') return s;
  return decide(s, { kind: 'order', order: s.pending.items.map((i) => i.id) }).state;
}

/** Dumps Test Chorus onto the field until the engine parks a loopBreak. */
function untilLoopBreak(s: GameState): GameState {
  for (let i = 0; i < 80; i++) {
    s = orderIfAsked(s);
    if (s.pending?.kind === 'loopBreak') return s;
    if (s.pending?.kind !== 'priority') throw new Error(`unexpected pending ${s.pending?.kind}`);
    s = place(s, 0, 'Test Chorus');
  }
  throw new Error('loopBreak was not reached');
}

describe('runaway caps (ADR-052)', () => {
  it('a single apply that would grow forever stops at MAX_STACK and parks loopBreak', () => {
    const s = untilLoopBreak(game());
    expect(s.pending?.kind).toBe('loopBreak');
    expect(s.stack.length).toBeLessThanOrEqual(MAX_STACK);
    expect(s.stack.length).toBeGreaterThan(0);

    const stacked = s.stack.length;
    const again = place(s, 0, 'Test Chorus');
    expect(again.pending?.kind).toBe('loopBreak');
    expect(again.stack.length).toBeLessThanOrEqual(MAX_STACK);
    expect(again.stack.length).toBe(stacked);
  });

  it('choosing a draw ends the game with winner null', () => {
    const s = untilLoopBreak(game());
    const r = decide(s, { kind: 'loopBreak', result: { kind: 'draw' } });
    expect(r.state.over).toEqual({ winner: null });
    expect(r.steps.some((st) => st.event.type === 'gameEnded' && st.event.winner === null)).toBe(true);
    expect(r.pending).toBeNull();
  });

  it('choosing a living winner ends the game; a lost seat is refused', () => {
    const s = untilLoopBreak(game());
    const dead = apply(s, { type: 'decide', seat: s.pending!.seat, decisionId: s.pending!.id, choice: { kind: 'loopBreak', result: { kind: 'winner', seat: 2 as never } } });
    expect(dead.error).toMatch(/already lost|no seat|that player/);

    const r = decide(s, { kind: 'loopBreak', result: { kind: 'winner', seat: 0 } });
    expect(r.state.over).toEqual({ winner: 0 });
    expect(r.steps.some((st) => st.event.type === 'gameEnded' && st.event.winner === 0)).toBe(true);
  });

  it('cancel is refused, and declareLoop below the floor is refused with the state intact', () => {
    const s = game();
    const early = apply(s, { type: 'declareLoop', seat: 0 });
    expect(early.error).toMatch(/not available/);
    expect(early.state).toBe(s);
    expect(early.state.pending?.kind).toBe('priority');

    const broken = untilLoopBreak(s);
    const cancel = apply(broken, {
      type: 'decide',
      seat: broken.pending!.seat,
      decisionId: broken.pending!.id,
      choice: { kind: 'cancel' },
    });
    expect(cancel.error).toMatch(/must be answered/);
    expect(cancel.state.pending?.kind).toBe('loopBreak');
  });

  it('tripRunaway parks loopBreak without throwing, for the drive cap', () => {
    const s = game();
    const r = tripRunaway(s, 'drive');
    expect(r.error).toBeUndefined();
    expect(r.pending?.kind).toBe('loopBreak');
    if (r.pending?.kind !== 'loopBreak') throw new Error('expected loopBreak');
    expect(r.pending.reason).toBe('drive');
    expect(r.pending.alive).toEqual([0, 1]);
  });
});
