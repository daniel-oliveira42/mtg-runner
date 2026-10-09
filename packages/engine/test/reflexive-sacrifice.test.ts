import { expect, it } from 'vitest';
import { fixtures, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const gate: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-reflexive-gate', name: 'Test Reflexive Gate',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Reflexive Gate', types: ['Land'], subtypes: [], oracleText: '',
    script: { abilities: [{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: {
      op: 'sacrificeSelf', whenYouDo: { op: 'gainLife', player: 'controller', amount: 1 },
    } }] },
  }],
};
const witness: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-sacrifice-witness', name: 'Test Sacrifice Witness',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Sacrifice Witness', oracleText: '', script: { abilities: [
    { kind: 'triggered', trigger: { on: 'leavesBattlefield', which: { types: ['Land'] } }, effect: { op: 'gainLife', player: 'controller', amount: 2 } },
    { kind: 'triggered', trigger: { on: 'sacrificed', which: { types: ['Land'] } }, effect: { op: 'gainLife', player: 'controller', amount: 3 } },
  ] } }],
};
function setup(source = gate): GameState {
  const cards = fixtures.deck([[source, 20], [witness, 20]]);
  return passUntil(start(twoPlayerConfig(cards, cards, { defs: [source, witness] })).state, atStep(0, 'main1'));
}
function resolveEntry(s: GameState): GameState {
  const original = s.stack.at(-1)!.stackId;
  return passUntil(s, x => !x.stack.some(item => item.stackId === original));
}

it('waits until the parent finishes, retaining a queued reflexive trigger across a saved decision', () => {
  const parked: CardDefinition = structuredClone(gate);
  const ab = parked.faces[0]!.script!.abilities[0]!;
  if (ab.kind !== 'triggered') throw new Error('missing fixture trigger');
  ab.effect = { op: 'sequence', effects: [ab.effect, { op: 'optional', prompt: 'Gain seven?', then: { op: 'gainLife', player: 'controller', amount: 7 } }] };
  let s = place(setup(parked), 0, parked.name);
  const life = s.players[0]!.life;
  s = resolveEntry(s);
  expect(s.pending?.kind).toBe('optional');
  expect(s.stack).toHaveLength(0);
  expect(s.triggerBatches).toHaveLength(1);
  expect(s.players[0]!.life).toBe(life);
  s = JSON.parse(JSON.stringify(s));
  s = decide(s, { kind: 'optional', accept: false }).state;
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack).toHaveLength(1);
  s = JSON.parse(JSON.stringify(s));
  s = passUntil(s, x => x.stack.length === 0);
  expect(s.players[0]!.life).toBe(life + 1);
});

it('cannot sacrifice a source now controlled by another player', () => {
  let s = place(setup(), 0, gate.name);
  const id = s.battlefield[0]!;
  const life = s.players.map(p => p.life);
  s = act(s, { type: 'manual.setController', seat: 0, objectId: id, controller: 1 }).state;
  s = resolveEntry(s);
  expect(s.stack).toHaveLength(0);
  expect(s.objects[id]!.controller).toBe(1);
  expect(s.players.map(p => p.life)).toEqual(life);
});

it('orders leave, sacrifice and reflexive triggers together in APNAP order', () => {
  let s = place(place(setup(), 0, witness.name), 1, witness.name);
  const life = s.players.map(p => p.life);
  s = resolveEntry(place(s, 0, gate.name));
  expect(s.pending).toMatchObject({ kind: 'order', seat: 0 });
  if (s.pending?.kind !== 'order') throw new Error('missing AP order');
  expect(s.pending.items).toHaveLength(3);
  s = JSON.parse(JSON.stringify(s));
  if (s.pending?.kind !== 'order') throw new Error('missing saved order');
  s = decide(s, { kind: 'order', order: s.pending.items.map(i => i.id).reverse() }).state;
  expect(s.pending).toMatchObject({ kind: 'order', seat: 1 });
  if (s.pending?.kind !== 'order') throw new Error('missing NAP order');
  expect(s.pending.items).toHaveLength(2);
  s = decide(s, { kind: 'order', order: s.pending.items.map(i => i.id) }).state;
  expect(s.stack.map(item => item.controller)).toEqual([0, 0, 0, 1, 1]);
  s = passUntil(s, x => x.stack.length === 0);
  expect(s.players.map(p => p.life)).toEqual([life[0]! + 6, life[1]! + 5]);
});
