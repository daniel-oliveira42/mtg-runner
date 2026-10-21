/**
 * A player counter the kit doesn't list (polimento 2.6e): any name typed at the
 * table becomes a counter, moved by delta like the listed ones.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start } from './helpers';
import { apply, fixtures, project } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;

const table = () =>
  start(multiplayerConfig([0, 1].map(() => fixtures.deck([[TEST_BEAR, 10], [FOREST, 30]])), { play: 'table' })).state;

describe('a generic player counter', () => {
  it('is created by its first delta and adds up from there, seen by everyone', () => {
    let s = table();
    s = act(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 1, counter: 'rad', delta: 3 }).state;
    const r = act(s, { type: 'manual.adjustPlayerCounter', seat: 1, player: 1, counter: 'rad', delta: 2 });
    expect(r.steps.map((st) => st.event)).toContainEqual({ type: 'playerCounterChanged', seat: 1, counter: 'rad', delta: 2, total: 5 });
    s = act(r.state, { type: 'manual.adjustPlayerCounter', seat: 0, player: 0, counter: 'saga do dragão', delta: 1 }).state;
    expect(project(s, 0).players[1]!.counters.rad).toBe(5);
    expect(project(s, 1).players[0]!.counters['saga do dragão']).toBe(1);
  });

  it('refuses a blank name, one with edge spaces, or one over 40 characters', () => {
    const s = table();
    for (const counter of ['', '   ', ' rad', 'x'.repeat(41)]) {
      expect(apply(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 0, counter, delta: 1 }).error).toBeDefined();
      expect(apply(s, { type: 'manual.setPlayerCounter', seat: 0, player: 0, counter, count: 1 }).error).toBeDefined();
    }
  });
});
