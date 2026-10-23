/**
 * A reveal arrives as raw JSON from a seat: `to` is 'all' or seats at the
 * table, `until` is 'endOfTurn' or null. Anything else is refused with the
 * state intact, so `project` never reads a malformed grant for any viewer.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, project, type Action, type GameState } from '@mtg-runner/engine';
import { act, mono, multiplayerConfig, start } from './helpers';

const { TEST_BEAR } = fixtures;

/** Three seats at the table, every hand full of bears. */
function three(): GameState {
  return start(multiplayerConfig([mono(TEST_BEAR), mono(TEST_BEAR), mono(TEST_BEAR)], { play: 'table' })).state;
}

const BAD_TO: unknown[] = [3, null, 'everyone', {}, [7], [-1], ['1'], [0.5], [null], undefined];
const BAD_UNTIL: unknown[] = ['forever', 0, {}, undefined];

function expectRefused(s: GameState, action: unknown): void {
  const r = apply(s, action as Action);
  expect(r.error, JSON.stringify(action)).toBeDefined();
  expect(r.state).toBe(s);
  expect(r.steps).toEqual([]);
}

describe('a reveal names its audience and its end', () => {
  it('manual.reveal refuses a `to` that is not "all" or seats at the table', () => {
    const s = three();
    const card = s.zones[0]!.hand[0]!;
    for (const to of BAD_TO) expectRefused(s, { type: 'manual.reveal', seat: 0, objectIds: [card], to, until: 'endOfTurn' });
  });

  it('manual.reveal refuses an `until` other than "endOfTurn" or null', () => {
    const s = three();
    const card = s.zones[0]!.hand[0]!;
    for (const until of BAD_UNTIL) expectRefused(s, { type: 'manual.reveal', seat: 0, objectIds: [card], to: 'all', until });
  });

  it('manual.revealHand refuses a `to` that is not "all" or seats at the table', () => {
    const s = three();
    for (const to of BAD_TO) expectRefused(s, { type: 'manual.revealHand', seat: 0, to });
  });

  it('a macro holding a malformed reveal is refused whole', () => {
    const s = three();
    const card = s.zones[0]!.hand[0]!;
    expectRefused(s, {
      type: 'manual.sequence',
      seat: 0,
      actions: [{ type: 'manual.reveal', seat: 0, objectIds: [card], to: 1, until: null }],
    });
  });

  it('well-formed reveals still go through and every seat can be projected', () => {
    const s0 = three();
    const [a, b, c] = s0.zones[0]!.hand;
    let s = act(s0, { type: 'manual.reveal', seat: 0, objectIds: [a!], to: 'all', until: 'endOfTurn' }).state;
    s = act(s, { type: 'manual.reveal', seat: 0, objectIds: [b!], to: [1], until: null }).state;
    s = act(s, { type: 'manual.reveal', seat: 0, objectIds: [c!], to: [1, 2], until: 'endOfTurn' }).state;
    expect(s.reveals).toEqual([
      { objectId: a, to: 'all', until: 'endOfTurn' },
      { objectId: b, to: [1], until: null },
      { objectId: c, to: [1, 2], until: 'endOfTurn' },
    ]);
    s = act(s, { type: 'manual.revealHand', seat: 1, to: [2] }).state;
    s = act(s, { type: 'manual.revealHand', seat: 2, to: 'all' }).state;
    for (const seat of [0, 1, 2]) expect(() => project(s, seat)).not.toThrow();
  });
});
