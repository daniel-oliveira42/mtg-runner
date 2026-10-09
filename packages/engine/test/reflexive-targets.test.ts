import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

// "{T}: You may sacrifice a creature. When you do, destroy target creature."
const altar: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-reflexive-altar', name: 'Test Reflexive Altar',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Reflexive Altar', types: ['Land'], subtypes: [], power: undefined, toughness: undefined, oracleText: '',
    script: { abilities: [{ kind: 'activated', cost: { tap: true }, effect: {
      op: 'sacrifice', player: 'controller', what: { types: ['Creature'] }, count: 1, upTo: true,
      whenYouDo: { targets: [{ kind: 'object', selector: { types: ['Creature'] } }], effect: { op: 'destroy', what: { target: 0 } } },
    } }] },
  }],
};
const witness: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-reflexive-witness', name: 'Test Reflexive Witness',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Reflexive Witness', oracleText: '', script: { abilities: [
    { kind: 'triggered', trigger: { on: 'dies', which: { types: ['Creature'], controller: 'you' } }, effect: { op: 'gainLife', player: 'controller', amount: 2 } },
  ] } }],
};
const bear = fixtures.TEST_BEAR;

function setup(): GameState {
  const cards = fixtures.deck([[altar, 10], [witness, 10], [bear, 20]]);
  let s = passUntil(start(twoPlayerConfig(cards, cards, { defs: [altar, witness, bear] })).state, atStep(0, 'main1'));
  s = place(place(place(s, 0, altar.name), 0, bear.name), 1, bear.name);
  return s;
}
const named = (s: GameState, name: string, seat: number) =>
  s.battlefield.filter(id => objectView(s, id).name === name && s.objects[id]!.controller === seat);
const activate = (s: GameState) => decide(s, { kind: 'activate', objectId: named(s, altar.name, 0)[0]!, abilityIndex: 0 }).state;
const resolveTop = (s: GameState) => {
  const top = s.stack.at(-1)!.stackId;
  return passUntil(s, x => x.pending?.kind !== 'priority' || !x.stack.some(i => i.stackId === top));
};

it('asks for no target on activation; the target is chosen only after the sacrifice, with a response window', () => {
  let s = activate(setup());
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack.at(-1)!.targetSpecs).toEqual([]);
  s = resolveTop(s);
  if (s.pending?.kind !== 'chooseObjects') throw new Error('missing sacrifice choice');
  expect(s.pending.min).toBe(0);
  const mine = named(s, bear.name, 0)[0]!;
  s = decide(s, { kind: 'chooseObjects', objectIds: [mine] }).state;
  expect(named(s, bear.name, 0)).toEqual([]);
  if (s.pending?.kind !== 'targets') throw new Error('missing reflexive target choice');
  const theirs = named(s, bear.name, 1)[0]!;
  expect(s.pending.legal[0]).toEqual([{ kind: 'object', objectId: theirs }]);
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: theirs }] }).state;
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack).toHaveLength(1);
  expect(named(s, bear.name, 1)).toHaveLength(1);
  s = resolveTop(s);
  expect(named(s, bear.name, 1)).toEqual([]);
});

it('declining the sacrifice creates no trigger', () => {
  let s = resolveTop(activate(setup()));
  s = decide(s, { kind: 'chooseObjects', objectIds: [] }).state;
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack).toHaveLength(0);
  expect(s.triggerBatches).toHaveLength(0);
  expect(named(s, bear.name, 1)).toHaveLength(1);
});

it('orders the reflexive trigger together with the triggers the sacrifice caused', () => {
  let s = place(setup(), 0, witness.name);
  const life = s.players[0]!.life;
  s = resolveTop(activate(s));
  s = decide(s, { kind: 'chooseObjects', objectIds: [named(s, bear.name, 0)[0]!] }).state;
  if (s.pending?.kind !== 'order') throw new Error('missing trigger order');
  expect(s.pending.items).toHaveLength(2);
  expect(s.triggerBatches).toHaveLength(1);
  s = decide(s, { kind: 'order', order: s.pending.items.map(i => i.id) }).state;
  if (s.pending?.kind !== 'targets') throw new Error('missing reflexive target choice');
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: named(s, bear.name, 1)[0]! }] }).state;
  s = passUntil(s, x => x.pending?.kind === 'priority' && x.stack.length === 0);
  expect(s.players[0]!.life).toBe(life + 2);
  expect(named(s, bear.name, 1)).toEqual([]);
});

it('keeps the trigger when the source left before resolution, and across a saved sacrifice choice', () => {
  let s = activate(setup());
  const source = named(s, altar.name, 0)[0]!;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: source, to: 'hand' }).state;
  s = resolveTop(s);
  expect(s.pending?.kind).toBe('chooseObjects');
  s = JSON.parse(JSON.stringify(s));
  s = decide(s, { kind: 'chooseObjects', objectIds: [named(s, bear.name, 0)[0]!] }).state;
  if (s.pending?.kind !== 'targets') throw new Error('missing reflexive target choice');
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: named(s, bear.name, 1)[0]! }] }).state;
  expect(s.stack.at(-1)!.name).toBe(altar.name);
  s = resolveTop(s);
  expect(named(s, bear.name, 1)).toEqual([]);
});

it('the sacrifice still happens when the reflexive trigger has no legal target', () => {
  let s = setup();
  s = act(s, { type: 'manual.moveCard', seat: 1, objectId: named(s, bear.name, 1)[0]!, to: 'hand' }).state;
  s = resolveTop(activate(s));
  s = decide(s, { kind: 'chooseObjects', objectIds: [named(s, bear.name, 0)[0]!] }).state;
  expect(named(s, bear.name, 0)).toEqual([]);
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack).toHaveLength(0);
});
