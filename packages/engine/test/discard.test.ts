/**
 * Cleanup hand-size discard (CR 514.1): `kind: 'discard'`, `TurnState.discardPending`
 * (ADR-019). Only the active seat is ever checked, and only in their own cleanup —
 * a mono `TEST_BEAR` deck (uncastable, no mana) is used throughout so hand size
 * grows only from the normal draw step, deterministically.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { act, decide, mono, passUntil, start, twoPlayerConfig } from './helpers';

const { TEST_BEAR } = fixtures;

function twoBears(seed = 42) {
  return twoPlayerConfig(mono(TEST_BEAR), mono(TEST_BEAR), { seed });
}

/** Reaches a discard pending for seat 1 with more than one card to discard, by
 * manually topping up their hand past the natural +1 from the draw step. */
function reachBigDiscard(): { s: GameState; p: Extract<DecisionRequest, { kind: 'discard' }> } {
  const r = start(twoBears());
  let s = passUntil(r.state, (x) => x.turn.active === 1 && x.pending?.kind === 'priority' && x.turn.step === 'main1');
  for (let i = 0; i < 3; i++) {
    const id = s.zones[1]!.library[0]!;
    s = act(fixtures.showTo(s, 1, id), { type: 'manual.moveCard', seat: 1, objectId: id, to: 'hand' }).state;
  }
  s = passUntil(s, (x) => x.pending?.kind === 'discard');
  return { s, p: s.pending as Extract<DecisionRequest, { kind: 'discard' }> };
}

describe('cleanup discard: opening the decision', () => {
  it('opens pending: "discard" for the active seat once their hand is over the limit', () => {
    const r = start(twoBears());
    const s = passUntil(r.state, (x) => x.pending?.kind === 'discard');
    const p = s.pending as Extract<DecisionRequest, { kind: 'discard' }>;
    expect(p.seat).toBe(1); // seat 0 skips its first draw (turn 1); seat 1 is the first to exceed 7
    expect(p.count).toBe(1);
    expect(p.candidates).toHaveLength(8);
  });

  it('a hand at exactly the limit (7) never opens a discard pending', () => {
    const r = start(twoBears());
    const s = passUntil(r.state, (x) => x.turn.number === 2);
    expect(s.zones[0]!.hand).toHaveLength(7);
    expect(s.zones[0]!.graveyard).toHaveLength(0); // seat 0 never discarded on the way here
  });
});

describe('cleanup discard: answering it', () => {
  it('discarding exactly the required count moves the cards to the graveyard and the turn advances', () => {
    const r = start(twoBears());
    const s = passUntil(r.state, (x) => x.pending?.kind === 'discard');
    const p = s.pending as Extract<DecisionRequest, { kind: 'discard' }>;

    const out = decide(s, { kind: 'discard', objectIds: [p.candidates[0]!] });
    expect(out.error).toBeUndefined();
    expect(out.steps.some((st) => st.event.type === 'discarded')).toBe(true);
    expect(out.state.zones[1]!.graveyard).toHaveLength(1);
    expect(out.state.zones[1]!.hand).toHaveLength(7);
    expect(out.state.turn.number).toBe(3);
    expect(out.state.turn.active).toBe(0);
  });

  it('rejects the wrong number of cards, atomically', () => {
    const { s, p } = reachBigDiscard();
    expect(p.count).toBeGreaterThan(1);
    const bad = apply(s, { type: 'decide', seat: 1, decisionId: p.id, choice: { kind: 'discard', objectIds: p.candidates.slice(0, p.count - 1) } });
    expect(bad.error).toMatch(/must discard exactly/);
    expect(bad.state).toBe(s);
  });

  it('rejects the same card listed twice, atomically', () => {
    const { s, p } = reachBigDiscard();
    const objectIds = [p.candidates[0]!, p.candidates[0]!, ...p.candidates.slice(1, p.count - 1)];
    expect(objectIds).toHaveLength(p.count);
    const bad = apply(s, { type: 'decide', seat: 1, decisionId: p.id, choice: { kind: 'discard', objectIds } });
    expect(bad.error).toMatch(/same card twice/);
    expect(bad.state).toBe(s);
  });

  it('rejects a card that is not in hand, atomically', () => {
    const { s, p } = reachBigDiscard();
    const objectIds = [...p.candidates.slice(0, p.count - 1), 999999];
    expect(objectIds).toHaveLength(p.count);
    const bad = apply(s, { type: 'decide', seat: 1, decisionId: p.id, choice: { kind: 'discard', objectIds } });
    expect(bad.error).toMatch(/not in hand/);
    expect(bad.state).toBe(s);
  });
});

describe('cleanup discard: CR 514.1 scope', () => {
  it('a non-active seat with an oversized hand is never asked at another seat\'s cleanup', () => {
    const r = start(twoBears());
    let s = passUntil(r.state, (x) => x.turn.active === 1 && x.pending?.kind === 'priority' && x.turn.step === 'main1');
    for (let i = 0; i < 3; i++) {
      const id = s.zones[0]!.library[0]!;
      s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' }).state;
    }
    expect(s.zones[0]!.hand.length).toBeGreaterThan(7);

    s = passUntil(s, (x) => x.pending?.kind === 'discard');
    expect(s.pending!.seat).toBe(1); // seat 1's own cleanup — seat 0's oversized hand is not asked here

    const p = s.pending as Extract<DecisionRequest, { kind: 'discard' }>;
    s = decide(s, { kind: 'discard', objectIds: [p.candidates[0]!] }).state;
    expect(s.turn.active).toBe(0);
    expect(s.turn.step).not.toBe('cleanup'); // turn 3 just began — seat 0 not asked yet either
    expect(s.zones[0]!.hand.length).toBeGreaterThan(7); // still oversized, waiting for its own cleanup
  });
});

describe('cleanup discard: interaction with concede and manual actions', () => {
  it('a seat that concedes while its own discard is pending exits cleanly', () => {
    const r = start(twoBears());
    let s = passUntil(r.state, (x) => x.pending?.kind === 'discard');
    expect(s.pending!.seat).toBe(1);

    s = act(s, { type: 'concede', seat: 1 }).state;
    expect(s.over).toEqual({ winner: 0 });
    expect(s.turn.discardPending).toHaveLength(0);
  });

  it('a manual action that shrinks the hand back to the limit closes the pending discard without asking', () => {
    const r = start(twoBears());
    let s = passUntil(r.state, (x) => x.pending?.kind === 'discard');
    const p = s.pending as Extract<DecisionRequest, { kind: 'discard' }>;
    expect(p.count).toBe(1);

    s = act(s, { type: 'manual.moveCard', seat: 1, objectId: p.candidates[0]!, to: 'battlefield' }).state;
    expect(s.turn.discardPending).toHaveLength(0);
    expect(s.pending!.kind).not.toBe('discard');
    expect(s.turn.active).toBe(0); // cleanup closed on its own, turn advanced
  });
});
