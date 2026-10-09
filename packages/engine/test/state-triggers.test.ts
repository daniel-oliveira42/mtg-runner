import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

// "When you control three or more Test Bears, sacrifice this."
const crowd: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-crowd-shy', name: 'Test Crowd Shy',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Crowd Shy', oracleText: '', script: { abilities: [{
    kind: 'triggered',
    trigger: { on: 'state', condition: { kind: 'compare', left: { count: { types: ['Creature'], controller: 'you', excludeSelf: true } }, op: '>=', right: 3 } },
    effect: { op: 'sacrifice', player: 'controller', what: { isSelf: true }, count: 1 },
  }] } }],
};
const bear = fixtures.TEST_BEAR;

function setup(): GameState {
  const deck = fixtures.deck([[crowd, 5], [bear, 35]]);
  return place(passUntil(start(twoPlayerConfig(deck, deck, { defs: [crowd, bear] })).state, atStep(0, 'main1')), 0, crowd.name);
}
const named = (s: GameState, name: string) => s.battlefield.filter(id => objectView(s, id).name === name);
const waiting = (s: GameState) => s.stack.filter(i => i.name === crowd.name).length + s.triggerBatches.flatMap(b => b.items).filter(i => i.name === crowd.name).length;

it('triggers once the condition holds, however it came about, and resolves through the stack', () => {
  let s = place(place(setup(), 0, bear.name), 0, bear.name);
  expect(waiting(s)).toBe(0);
  s = place(s, 0, bear.name);
  expect(s.stack).toHaveLength(1);
  expect(named(s, crowd.name)).toHaveLength(1);
  s = passUntil(s, x => x.stack.length === 0);
  expect(named(s, crowd.name)).toEqual([]);
});

it('does not trigger again while an instance waits, and has no intervening "if" on resolution', () => {
  let s = place(place(place(setup(), 0, bear.name), 0, bear.name), 0, bear.name);
  s = place(s, 0, bear.name);
  expect(waiting(s)).toBe(1);
  for (const id of named(s, bear.name)) s = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' }).state;
  expect(waiting(s)).toBe(1);
  s = JSON.parse(JSON.stringify(s));
  s = decide(s, { kind: 'pass' }).state;
  s = passUntil(s, x => x.stack.length === 0);
  expect(named(s, crowd.name)).toEqual([]);
});
