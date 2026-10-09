import { expect, it } from 'vitest';
import { fixtures, matchesSelector, objectView, type Ability, type CardDefinition, type Condition, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const creature = (name: string, abilities: Ability[], power = 2): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, power, toughness: 3, oracleText: '', script: { abilities } }],
});
const monarchEnd = (key: 'condition' | 'onlyIf'): Ability => {
  const check: Condition = { kind: 'isMonarch', who: 'subjectPlayer' };
  return { kind: 'triggered', trigger: { on: 'endStep', whose: 'each' }, [key]: check, effect: { op: 'gainLife', player: 'controller', amount: 1 } };
};
const herald = creature('Test Crown Herald', [monarchEnd('onlyIf')]);
const steward = creature('Test Crown Steward', [monarchEnd('condition')]);
const lancer = creature('Test Parting Lancer', [
  { kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'dealDamage', amount: { powerOf: 'self' }, to: { target: 0 } }, targets: [{ kind: 'player', who: 'opponent' }] },
], 3);
const defs = [herald, steward, lancer, fixtures.FOREST];
const deck = fixtures.deck([[herald, 3], [steward, 3], [lancer, 3], [fixtures.FOREST, 20]]);
const setup = () => passUntil(start(twoPlayerConfig(deck, deck, { defs })).state, atStep(0, 'main1'));
const settle = (s: GameState) => passUntil(s, (x) => x.pending?.kind !== 'priority' || (x.stack.length === 0 && x.triggerBatches.length === 0));
const named = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
const crown = (s: GameState, player: number) => act(s, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player }).state;
const endTrigger = (s: GameState) => passUntil(s, (x) => x.turn.step === 'end' && x.stack.length > 0 && x.pending?.kind === 'priority', 100);

it('onlyIf is checked when it triggers and not again on resolution; condition is checked both times', () => {
  for (const [name, gains] of [[herald.name, 1], [steward.name, 0]] as const) {
    let s = endTrigger(crown(place(setup(), 0, name), 0));
    const life = s.players[0]!.life;
    s = settle(crown(JSON.parse(JSON.stringify(s)) as GameState, 1));
    expect(s.players[0]!.life).toBe(life + gains);
  }
});

it('onlyIf false when the event happens means it never triggers, even if it becomes true later', () => {
  let s = place(setup(), 0, herald.name);
  s = passUntil(s, (x) => x.turn.step === 'cleanup' || (x.turn.step === 'end' && x.stack.length > 0), 100);
  expect([s.turn.step, s.stack.length]).toEqual(['cleanup', 0]);
});

it('powerOf self reads the last known power of a source that left with its trigger pending, then the memory goes', () => {
  let s = place(setup(), 0, lancer.name);
  const id = named(s, lancer.name)[0]!;
  s = passUntil(s, (x) => x.pending?.kind === 'targets' || x.stack.length > 0, 10);
  if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
  s = act(s, { type: 'manual.addModifier', seat: 0, objectId: id, modifier: { power: 2, until: 'endOfTurn' } }).state;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' }).state;
  expect(s.departedSourcePower).toEqual({ [id]: 5 });
  const life = s.players[1]!.life;
  s = settle(s);
  expect(s.players[1]!.life).toBe(life - 5);
  expect(s.departedSourcePower).toBeUndefined();
});

it('ownedBy reads the owner whoever controls it; controller reads the controller', () => {
  let s = place(setup(), 0, herald.name);
  const id = named(s, herald.name)[0]!;
  s = act(s, { type: 'manual.setController', seat: 0, objectId: id, controller: 1 }).state;
  expect([0, 1].map((seat) => matchesSelector(s, id, { ownedBy: 'you' }, seat, null))).toEqual([true, false]);
  expect([0, 1].map((seat) => matchesSelector(s, id, { controller: 'you' }, seat, null))).toEqual([false, true]);
});
