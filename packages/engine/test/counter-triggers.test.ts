import { expect, it } from 'vitest';
import { fixtures, objectView, type Ability, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const watch: Ability = { kind: 'triggered', trigger: { on: 'countersAdded', which: 'self', counter: '+1/+1', by: 'you' }, effect: { op: 'draw', player: 'controller', count: 1 } };
function creature(id: string, name: string, abilities: Ability[]): CardDefinition {
  return { ...fixtures.TEST_BEAR, oracleId: id, name, faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, oracleText: '', script: { abilities } }] };
}
const observer = creature('test-counter-observer', 'Test Counter Observer', [watch]);
const setter = creature('test-counter-setter', 'Test Counter Setter', [
  ...[3, -1, 0].map(count => ({ kind: 'activated', cost: {}, targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
    effect: { op: 'addCounters', what: { target: 0 }, counter: '+1/+1', count },
  }) as Ability),
  { kind: 'activated', cost: {}, targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
    effect: { op: 'addCounters', what: { target: 0 }, counter: 'charge', count: 1 } },
]);

it('counter triggers match the player putting them and count a positive batch once, ignoring removals/zero/other counters', () => {
  const cards = fixtures.deck([[observer, 20], [setter, 20]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [observer, setter] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = place(place(place(s, 0, observer.name), 0, setter.name), 1, setter.name);
  const target = s.battlefield.find(id => objectView(s, id).name === observer.name)!;
  function add(state: GameState, seat: number, abilityIndex: number): GameState {
    if (state.pending?.seat !== seat) state = decide(state, { kind: 'pass' }).state;
    const source = state.battlefield.find(id => objectView(state, id).name === setter.name && state.objects[id]!.controller === seat)!;
    state = decide(state, { kind: 'activate', objectId: source, abilityIndex }).state;
    state = decide(state, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    return passUntil(state, x => x.stack.length === 0 && x.pending?.kind === 'priority');
  }
  const hand = s.zones[0]!.hand.length;
  s = add(s, 1, 0);
  expect(s.objects[target]!.counters['+1/+1']).toBe(3);
  expect(s.zones[0]!.hand).toHaveLength(hand);
  s = add(s, 0, 0);
  expect(s.zones[0]!.hand).toHaveLength(hand + 1);
  s = add(s, 0, 0);
  expect(s.zones[0]!.hand).toHaveLength(hand + 2);
  for (const index of [1, 2, 3]) s = add(s, 0, index);
  expect(s.zones[0]!.hand).toHaveLength(hand + 2);
});

it('counters on entry and ETB triggers share the same ordering decision (CR 122.6)', () => {
  const entered = creature('test-entered-counter', 'Test Entered Counter', [
    { kind: 'entersWithCounters', counter: '+1/+1', count: 2 }, watch,
    { kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'gainLife', player: 'controller', amount: 1 } },
  ]);
  const cards = fixtures.deck([[entered, 40]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [entered] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = place(s, 0, entered.name);
  expect(s.pending?.kind).toBe('order');
  if (s.pending?.kind !== 'order') throw new Error('expected ordering');
  expect(s.pending.items).toHaveLength(2);
  const hand = s.zones[0]!.hand.length;
  const life = s.players[0]!.life;
  s = decide(s, { kind: 'order', order: s.pending.items.map(i => i.id).reverse() }).state;
  s = passUntil(s, x => x.stack.length === 0 && x.pending?.kind === 'priority');
  expect(s.zones[0]!.hand).toHaveLength(hand + 1);
  expect(s.players[0]!.life).toBe(life + 1);
});
