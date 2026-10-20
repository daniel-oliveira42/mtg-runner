/**
 * Table macros: `manual.sequence` applies its gestures in order as one action
 * — all of them or none, for the seat that sent it.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start } from './helpers';
import { apply, fixtures, type Action, type DeckList, type GameState, type TokenSpec } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;
const deck = (): DeckList => fixtures.deck([[FOREST, 20], [TEST_BEAR, 20]]);
const FOOD: TokenSpec = { name: 'Test Snack', types: ['Artifact'], subtypes: ['Food'], colors: [], keywords: [] };

function table(): GameState {
  return start(multiplayerConfig([deck(), deck(), deck()], { play: 'table' })).state;
}

describe('manual.sequence', () => {
  it('runs every gesture in order, announced first by macroUsed', () => {
    const s = table();
    const hand = s.zones[0]!.hand.length;
    const r = act(s, {
      type: 'manual.sequence',
      seat: 0,
      label: 'Lanche e compra',
      actions: [
        { type: 'manual.createToken', seat: 0, token: FOOD, count: 3 },
        { type: 'manual.draw', seat: 0, player: 0, count: 2 },
        { type: 'manual.adjustLife', seat: 0, player: 1, delta: -1 },
      ],
    });
    expect(r.steps[0]!.event).toEqual({ type: 'macroUsed', seat: 0, label: 'Lanche e compra' });
    expect(r.state.battlefield.filter((id) => r.state.objects[id]!.controller === 0)).toHaveLength(3);
    expect(r.state.zones[0]!.hand).toHaveLength(hand + 2);
    expect(r.state.players[1]!.life).toBe(s.players[1]!.life - 1);
  });

  it('is all or nothing: one refused gesture leaves the state as it was', () => {
    const s = table();
    const r = apply(s, {
      type: 'manual.sequence',
      seat: 0,
      label: 'quebrada',
      actions: [
        { type: 'manual.adjustLife', seat: 0, player: 1, delta: -3 },
        { type: 'manual.createToken', seat: 0, token: FOOD, count: 500 },
      ],
    });
    expect(r.error).toMatch(/1 to 99/);
    expect(r.state).toBe(s);
  });

  it('acts for its own seat only, holds manual gestures only and never nests', () => {
    const s = table();
    const seq = (actions: Action[]): Action => ({ type: 'manual.sequence', seat: 0, label: 'x', actions });
    expect(apply(s, seq([{ type: 'manual.adjustLife', seat: 1, player: 1, delta: 5 }])).error).toMatch(/own seat/);
    expect(apply(s, seq([{ type: 'concede', seat: 0 }])).error).toMatch(/manual gestures/);
    expect(apply(s, seq([seq([{ type: 'manual.shuffle', seat: 0, player: 0 }])])).error).toMatch(/manual gestures/);
    expect(apply(s, seq([])).error).toMatch(/1 to 60/);
  });

  it('keeps each gesture\'s own checks: a table-only gesture is refused in the scripted game', () => {
    const s = start(multiplayerConfig([deck(), deck()])).state;
    const seat = s.turn.active;
    const r = apply(s, { type: 'manual.sequence', seat, label: 'x', actions: [{ type: 'manual.setStep', seat, step: 'main1' }] });
    expect(r.error).toMatch(/not available/);
  });
});
