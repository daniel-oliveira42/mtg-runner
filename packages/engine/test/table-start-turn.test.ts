/**
 * Table mode: "Começar turno" — one gesture untaps what the active seat
 * controls (but "doesn't untap"), draws 1 and moves the marker to main 1.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, place, start } from './helpers';
import { apply, fixtures, type DeckList, type GameState } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;
const deck = (): DeckList => fixtures.deck([[FOREST, 20], [TEST_BEAR, 20]]);

function tableWithBoard(): { s: GameState; forests: number[]; held: number; theirs: number } {
  let s = start(multiplayerConfig([deck(), deck(), deck()], { play: 'table' })).state;
  s = place(s, 0, 'Forest');
  s = place(s, 0, 'Forest');
  s = place(s, 0, 'Forest');
  s = place(s, 1, 'Forest');
  const mine = s.battlefield.filter((id) => s.objects[id]!.controller === 0);
  const theirs = s.battlefield.find((id) => s.objects[id]!.controller === 1)!;
  for (const id of [...mine, theirs]) s = act(s, { type: 'manual.tap', seat: s.objects[id]!.controller, objectId: id, tapped: true }).state;
  const held = mine[2]!;
  s = act(s, { type: 'manual.addModifier', seat: 0, objectId: held, modifier: { flags: ['doesntUntap'], until: null, note: 'stays' } }).state;
  return { s, forests: mine.slice(0, 2), held, theirs };
}

describe('manual.startTurn', () => {
  it('untaps yours but "doesn\'t untap", draws 1 and goes to main 1, in one step', () => {
    const { s, forests, held, theirs } = tableWithBoard();
    const hand = s.zones[0]!.hand.length;
    const r = act(s, { type: 'manual.startTurn', seat: 0 });
    for (const id of forests) expect(r.state.objects[id]!.tapped).toBe(false);
    expect(r.state.objects[held]!.tapped).toBe(true);
    expect(r.state.objects[theirs]!.tapped).toBe(true);
    expect(r.state.zones[0]!.hand).toHaveLength(hand + 1);
    expect(r.state.turn.step).toBe('main1');
    expect(r.steps.at(-1)!.event).toEqual({ type: 'turnStarted', seat: 0, untapped: 2, drew: 1 });
  });

  it('is one action: applying it once from the state before is the whole undo', () => {
    const { s } = tableWithBoard();
    const r = act(s, { type: 'manual.startTurn', seat: 0 });
    // the ring keeps the state before each action — nothing in between to stop at
    expect(r.steps.filter((st) => st.event.type === 'tapped')).toHaveLength(2);
    expect(apply(s, { type: 'manual.startTurn', seat: 0 }).state).toEqual(r.state);
  });

  it('only the active seat, and only before main 1', () => {
    const { s } = tableWithBoard();
    expect(apply(s, { type: 'manual.startTurn', seat: 1 }).error).toMatch(/active player/);
    const started = act(s, { type: 'manual.startTurn', seat: 0 }).state;
    expect(apply(started, { type: 'manual.startTurn', seat: 0 }).error).toMatch(/already started/);
    const drawStep = act(s, { type: 'manual.setStep', seat: 0, step: 'draw' }).state;
    expect(apply(drawStep, { type: 'manual.startTurn', seat: 0 }).error).toBeUndefined();
  });

  it('is a table gesture: the scripted game refuses it', () => {
    const s = start(multiplayerConfig([deck(), deck()])).state;
    expect(apply(s, { type: 'manual.startTurn', seat: s.turn.active }).error).toMatch(/not available/);
  });
});
