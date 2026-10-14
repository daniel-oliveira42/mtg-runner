import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type Effect, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const watcher = (name: string, trigger: 'putIntoGraveyard' | 'leavesGraveyard', oneOrMore: boolean): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, oracleText: '', script: { abilities: [{
    kind: 'triggered',
    trigger: { on: trigger, which: { controller: 'you' }, ...(oneOrMore ? { oneOrMore: true as const } : {}) },
    effect: { op: 'gainLife', player: 'controller', amount: trigger === 'leavesGraveyard' ? 'eventAmount' : 1 },
  }] } }],
});
const batchWatcher = watcher('Test Batch Watcher', 'putIntoGraveyard', true);
const cardWatcher = watcher('Test Card Watcher', 'putIntoGraveyard', false);
const leaveWatcher = watcher('Test Leave Watcher', 'leavesGraveyard', true);
const lever = (name: string, effect: Effect): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, types: ['Land'], subtypes: [], oracleText: '',
    script: { abilities: [{ kind: 'activated', cost: { tap: true }, effect }] } }],
});
const millThree = lever('Test Mill Lever', { op: 'mill', player: 'controller', count: 3 });
const millTwice = lever('Test Twin Lever', { op: 'sequence', effects: [
  { op: 'mill', player: 'controller', count: 1 },
  { op: 'optional', prompt: 'Go on?', then: { op: 'mill', player: 'controller', count: 1 } },
] });
const exileAll = lever('Test Exile Lever', { op: 'exile', what: { inZone: 'graveyard', of: 'controller', filter: {} } });
const defs = [batchWatcher, cardWatcher, leaveWatcher, millThree, millTwice, exileAll, fixtures.TEST_BEAR, fixtures.FOREST];

function setup(...names: string[]): GameState {
  const deck = fixtures.deck([...defs.map(d => [d, 3] as [CardDefinition, number]), [fixtures.FOREST, 10]]);
  let s = passUntil(start(twoPlayerConfig(deck, deck, { defs })).state, atStep(0, 'main1'));
  for (const n of names) s = place(s, 0, n);
  return s;
}
const fire = (s: GameState, name: string) =>
  decide(s, { kind: 'activate', objectId: s.battlefield.find(id => objectView(s, id).name === name)!, abilityIndex: 0 }).state;
const settle = (s: GameState) => {
  for (let i = 0; i < 60 && s.pending; i++) {
    if (s.pending.kind === 'priority' && s.stack.length === 0 && s.triggerBatches.length === 0) break;
    if (s.pending.kind === 'order') s = decide(s, { kind: 'order', order: s.pending.items.map(x => x.id) }).state;
    else if (s.pending.kind === 'optional') s = decide(s, { kind: 'optional', accept: true }).state;
    else s = decide(s, { kind: 'pass' }).state;
  }
  return s;
};

it('one mill of three triggers a "one or more" ability once, a per-card ability three times', () => {
  let s = setup(batchWatcher.name, cardWatcher.name, millThree.name);
  const life = s.players[0]!.life;
  s = settle(fire(s, millThree.name));
  expect(s.players[0]!.life).toBe(life + 1 + 3);
});

it('separate effects of one resolution are separate events, also across a parked decision', () => {
  let s = setup(batchWatcher.name, millTwice.name);
  const life = s.players[0]!.life;
  s = fire(s, millTwice.name);
  s = passUntil(s, x => x.pending?.kind === 'optional');
  s = JSON.parse(JSON.stringify(s));
  s = settle(s);
  expect(s.players[0]!.life).toBe(life + 2);
});

it('the merged trigger carries the greatest mana value among the cards that left together', () => {
  let s = setup(leaveWatcher.name, exileAll.name);
  for (const name of [fixtures.FOREST.name, fixtures.TEST_BEAR.name, fixtures.FOREST.name]) {
    const id = s.zones[0]!.library.find(o => objectView(s, o).name === name)!;
    s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' }).state;
  }
  const life = s.players[0]!.life;
  s = settle(fire(s, exileAll.name));
  expect(s.zones[0]!.graveyard).toEqual([]);
  expect(s.players[0]!.life).toBe(life + 2); // Test Bear's mana value, once
});
