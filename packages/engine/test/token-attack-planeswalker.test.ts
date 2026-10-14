import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState, type TokenSpec } from '@mtg-runner/engine';
import { act, decide, multiplayerConfig, passUntil, start } from './helpers';

const SOLDIER: TokenSpec = { name: 'Soldier', colors: ['W'], types: ['Creature'], subtypes: ['Soldier'], power: 1, toughness: 1, keywords: [] };
// "{T}: for each opponent, create two 1/1 Soldiers tapped and attacking that player or a planeswalker they control; put a +1/+1 counter on each of them."
const rally: CardDefinition = {
  ...fixtures.TEST_BEAR, oracleId: 'test-rally-banner', name: 'Test Rally Banner',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Rally Banner', types: ['Land'], subtypes: [], oracleText: '', script: { abilities: [
    { kind: 'activated', cost: { tap: true }, effect: { op: 'sequence', effects: [
      { op: 'createToken', player: 'controller', token: SOLDIER, count: 2, attacking: 'eachOpponent' },
      { op: 'addCounters', what: 'chosen', counter: '+1/+1', count: 1 },
    ] } },
  ] } }],
};
const defs = [rally, fixtures.TEST_WALKER, fixtures.FOREST];
const deck = fixtures.deck([[rally, 3], [fixtures.TEST_WALKER, 4], [fixtures.FOREST, 20]]);

function setup(walkersForSeat1: number): GameState {
  let s = passUntil(start(multiplayerConfig([deck, deck, deck], { defs })).state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
  const place = (seat: number, name: string) => {
    const id = [...s.zones[seat]!.hand, ...s.zones[seat]!.library].find((o) => objectView(s, o).name === name)!;
    s = act(fixtures.showTo(s, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
  };
  place(0, rally.name);
  for (let i = 0; i < walkersForSeat1; i++) place(1, 'Test Swarm Queen');
  const banner = s.battlefield.find((id) => objectView(s, id).name === rally.name)!;
  return decide(s, { kind: 'activate', objectId: banner, abilityIndex: 0 }).state;
}
const toResolution = (s: GameState) => passUntil(s, (x) => x.pending?.kind !== 'priority' || (x.stack.length === 0 && x.triggerBatches.length === 0));
const soldiers = (s: GameState) => s.battlefield.filter((id) => objectView(s, id).name === 'Soldier');

it('asks once per token attacking an opponent with planeswalkers, across a saved game; the tokens stay `chosen`', () => {
  let s = toResolution(setup(2));
  const walkers = s.battlefield.filter((id) => objectView(s, id).name === 'Test Swarm Queen');
  for (const pick of [[walkers[1]!], []]) {
    if (s.pending?.kind !== 'chooseObjects') throw new Error('missing planeswalker choice');
    expect([[...s.pending.candidates].sort(), s.pending.min, s.pending.max]).toEqual([[...walkers].sort(), 0, 1]);
    s = decide(JSON.parse(JSON.stringify(s)) as GameState, { kind: 'chooseObjects', objectIds: pick }).state;
  }
  s = toResolution(s);
  expect(soldiers(s).map((id) => [s.objects[id]!.attacking, s.objects[id]!.attackingPlaneswalker ?? null, s.objects[id]!.counters['+1/+1']])).toEqual([
    [1, walkers[1], 1],
    [1, null, 1],
    [2, null, 1],
    [2, null, 1],
  ]);
});

it('does not ask when no opponent controls a planeswalker', () => {
  const s = toResolution(setup(0));
  expect(s.pending?.kind).toBe('priority');
  expect(soldiers(s).map((id) => s.objects[id]!.attacking)).toEqual([1, 1, 2, 2]);
});
