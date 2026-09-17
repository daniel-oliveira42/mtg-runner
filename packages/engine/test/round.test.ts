/**
 * turn.number = one player's turn; turn.round = full cycle of alive seats
 * from startingPlayer (bumps when turn order wraps back to the round leader).
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project } from '@mtg-runner/engine';
import { act, mono, multiplayerConfig, passUntil, start } from './helpers';

const { FOREST, MOUNTAIN, PLAINS, ISLAND } = fixtures;

describe('turn.round', () => {
  it('stays at 1 for the first full cycle, then bumps when the starting seat returns', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS), mono(ISLAND)]));
    expect(r.state.turn.number).toBe(1);
    expect(r.state.turn.active).toBe(0);
    expect(r.state.turn.round).toBe(1);
    expect(project(r.state, 0).turn.round).toBe(1);

    let s = passUntil(r.state, (x) => x.turn.number === 2 && x.turn.step === 'main1');
    expect(s.turn.active).toBe(1);
    expect(s.turn.round).toBe(1);

    s = passUntil(s, (x) => x.turn.number === 4 && x.turn.step === 'main1');
    expect(s.turn.active).toBe(3);
    expect(s.turn.round).toBe(1);

    s = passUntil(s, (x) => x.turn.number === 5 && x.turn.step === 'main1');
    expect(s.turn.active).toBe(0);
    expect(s.turn.round).toBe(2);
  });

  it('keeps the current round when the starting seat is eliminated mid-cycle', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS), mono(ISLAND)]));
    let s = act(r.state, { type: 'concede', seat: 0 }).state;
    expect(s.players[0]!.lost).toBe(true);

    // seat 1 picks up the same round — not a premature bump to 2
    s = passUntil(s, (x) => x.turn.active === 1 && x.turn.number > r.state.turn.number && x.turn.step === 'main1');
    expect(s.turn.round).toBe(1);

    // after 1→2→3, wrapping to 1 opens round 2
    s = passUntil(s, (x) => x.turn.active === 1 && x.turn.round === 2 && x.turn.step === 'main1');
    expect(s.turn.round).toBe(2);
    expect(s.turn.number).toBe(5);
  });
});
