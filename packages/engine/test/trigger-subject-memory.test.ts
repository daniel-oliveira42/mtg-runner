import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const field: CardDefinition = { ...fixtures.PLAINS, oracleId: 'test-shifting-field', name: 'Test Shifting Field',
  faces: [
    { ...fixtures.PLAINS.faces[0]!, name: 'Test Shifting Field', oracleText: '' },
    { ...fixtures.FOREST.faces[0]!, name: 'Test Woodland Face', oracleText: '' },
  ],
};
const watcher: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-subtype-watcher', name: 'Test Subtype Watcher',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Subtype Watcher', oracleText: '', script: { abilities: [
    { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { types: ['Land'], controller: 'you' } }, effect: {
      op: 'conditional', if: { kind: 'subjectHasSubtype', subtype: 'Plains' },
      then: { op: 'gainLife', player: 'controller', amount: 7 }, else: { op: 'gainLife', player: 'controller', amount: 1 },
    } },
  ] } }],
};
function setup(land = field, observer = watcher): GameState {
  const cards = fixtures.deck([[land, 20], [observer, 20]]);
  let s = passUntil(start(twoPlayerConfig(cards, cards, { defs: [land, observer] })).state, atStep(0, 'main1'));
  return place(s, 0, observer.name);
}
function resolveAll(s: GameState): GameState {
  return passUntil(s, x => x.pending?.kind === 'priority' && x.stack.length === 0);
}
const fieldId = (s: GameState) => s.battlefield.find(id => objectView(s, id).name === field.name)!;
const flip = (s: GameState, id: number) => act(s, { type: 'manual.transform', seat: 0, objectId: id }).state;
const leave = (s: GameState, id: number) => act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' }).state;

it.each([
  { initial: 'Plains', transform: false, departs: false, gain: 7 },
  { initial: 'Plains', transform: true, departs: false, gain: 1 },
  { initial: 'Plains', transform: false, departs: true, gain: 7 },
  { initial: 'Plains', transform: true, departs: true, gain: 1 },
  { initial: 'Forest', transform: true, departs: false, gain: 7 },
  { initial: 'Forest', transform: true, departs: true, gain: 7 },
])('uses current/last subtype: $initial, transform=$transform, departs=$departs', ({ initial, transform, departs, gain }) => {
  const land = structuredClone(field);
  if (initial === 'Forest') {
    land.faces[0]!.subtypes = ['Forest'];
    land.faces[1]!.subtypes = ['Plains'];
  }
  let s = place(setup(land), 0, land.name);
  const id = fieldId(s), life = s.players[0]!.life;
  if (transform) s = flip(s, id);
  if (departs) s = leave(s, id);
  s = resolveAll(JSON.parse(JSON.stringify(s)));
  expect(s.players[0]!.life).toBe(life + gain);
  expect(s.departedSubjectSubtypes).toBeUndefined();
});

it('does not read a returning card as the old object; each trigger reads its own subject', () => {
  let s = place(setup(), 0, field.name);
  const old = fieldId(s), life = s.players[0]!.life, card = s.objects[old]!.cardId;
  s = leave(flip(s, old), old); // This old object was a Forest when it left.
  const returned = s.zones[0]!.hand.find(id => s.objects[id]!.cardId === card)!;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: returned, to: 'battlefield' }).state;
  expect(fieldId(s)).not.toBe(old); // Its front is a Plains again.
  expect(s.stack).toHaveLength(2);
  s = resolveAll(JSON.parse(JSON.stringify(s)));
  expect(s.players[0]!.life).toBe(life + 1 + 7);
  expect(s.departedSubjectSubtypes).toBeUndefined();
});

it('retains the snapshot for both ordered triggers until the last reference resolves', () => {
  let s = place(place(setup(), 0, watcher.name), 0, field.name);
  const id = fieldId(s), life = s.players[0]!.life;
  expect(s.pending?.kind).toBe('order');
  s = JSON.parse(JSON.stringify(leave(s, id)));
  if (s.pending?.kind !== 'order') throw new Error('missing trigger order');
  s = decide(s, { kind: 'order', order: s.pending.items.map(i => i.id) }).state;
  s = passUntil(s, x => x.stack.length === 1);
  expect(s.players[0]!.life).toBe(life + 7);
  expect(s.departedSubjectSubtypes?.[id]).toEqual(['Plains']);
  s = resolveAll(s);
  expect(s.players[0]!.life).toBe(life + 14);
  expect(s.departedSubjectSubtypes).toBeUndefined();
});

it('takes the last subtype when a subject departs during a parked resolution', () => {
  const observer = structuredClone(watcher);
  const ab = observer.faces[0]!.script!.abilities[0]!;
  if (ab.kind !== 'triggered') throw new Error('missing trigger');
  ab.effect = { op: 'optional', prompt: 'Apply the effect?', then: ab.effect };
  let s = place(setup(field, observer), 0, field.name);
  const id = fieldId(s), life = s.players[0]!.life;
  s = passUntil(s, x => x.pending?.kind === 'optional');
  s = JSON.parse(JSON.stringify(leave(flip(s, id), id)));
  s = decide(s, { kind: 'optional', accept: true }).state;
  expect(s.players[0]!.life).toBe(life + 1);
  expect(s.departedSubjectSubtypes).toBeUndefined();
});
