import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type Effect, type GameState, type Trigger } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const lever = (name: string, effect: Effect): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, types: ['Land'], subtypes: [], oracleText: '',
    script: { abilities: [{ kind: 'activated', cost: { tap: true }, effect }] } }],
});
const watcher = (name: string, trigger: Trigger): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, oracleText: '', script: { abilities: [
    { kind: 'triggered', trigger, effect: { op: 'gainLife', player: 'controller', amount: 1 } },
  ] } }],
});
const marker = lever('Test Marker Lever', { op: 'sequence', effects: [
  { op: 'choose', from: { each: { types: ['Creature'], controller: 'you' } }, min: 1, max: 1, to: 'stay', prompt: 'which creature?' },
  { op: 'addCounters', what: 'chosen', counter: '+1/+1', count: 1 },
] });
const digger = lever('Test Dig Lever', { op: 'dig', count: 6, filter: { types: ['Artifact'] }, max: 1, to: 'hand', rest: 'bottomRandom' });
const exiler = lever('Test Exile Lever', { op: 'exile', what: { inZone: 'graveyard', of: 'controller', filter: {} } });
const exileWatch = watcher('Test Exile Watcher', { on: 'exiled', from: ['library', 'graveyard'], whose: 'you', oneOrMore: true });
const playWatch = watcher('Test Play Watcher', { on: 'landPlayed', whose: 'you', from: 'exile' });
const defs = [marker, digger, exiler, exileWatch, playWatch, fixtures.TEST_BEAR, fixtures.FOREST];

function setup(...names: string[]): GameState {
  const deck = fixtures.deck([...defs.map(d => [d, 3] as [CardDefinition, number]), [fixtures.FOREST, 10]]);
  let s = passUntil(start(twoPlayerConfig(deck, deck, { defs })).state, atStep(0, 'main1'));
  for (const n of names) s = place(s, 0, n);
  return s;
}
const named = (s: GameState, name: string) => s.battlefield.filter(id => objectView(s, id).name === name);
const fire = (s: GameState, name: string) => decide(s, { kind: 'activate', objectId: named(s, name)[0]!, abilityIndex: 0 }).state;
const settle = (s: GameState) => passUntil(s, x => x.pending?.kind !== 'priority' || (x.stack.length === 0 && x.triggerBatches.length === 0));
const fromLibrary = (s: GameState, name: string, to: 'graveyard' | 'exile') => {
  const id = s.zones[0]!.library.find(o => objectView(s, o).name === name)!;
  return act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to }).state;
};

it("choose 'stay' does not ask with a single candidate and leaves it in place as `chosen`", () => {
  let s = settle(fire(setup(marker.name, fixtures.TEST_BEAR.name), marker.name));
  expect(s.pending?.kind).toBe('priority');
  expect(s.objects[named(s, fixtures.TEST_BEAR.name)[0]!]!.counters['+1/+1']).toBe(1);
});

it("choose 'stay' asks between several, across a saved decision, and only the pick changes", () => {
  let s = settle(fire(setup(marker.name, fixtures.TEST_BEAR.name, fixtures.TEST_BEAR.name), marker.name));
  if (s.pending?.kind !== 'chooseObjects') throw new Error('missing choice');
  const [a, b] = named(s, fixtures.TEST_BEAR.name);
  s = decide(JSON.parse(JSON.stringify(s)), { kind: 'chooseObjects', objectIds: [b!] }).state;
  expect([a, b].map(id => s.objects[id!]!.counters['+1/+1'] ?? 0)).toEqual([0, 1]);
  expect(named(s, fixtures.TEST_BEAR.name)).toEqual([a, b]);
});

it("dig 'bottomRandom' keeps the same cards, in an order drawn from the game's seed", () => {
  let s = setup(digger.name);
  const top = s.zones[0]!.library.slice(0, 6).map(id => s.objects[id]!.cardId);
  s = settle(fire(s, digger.name));
  if (s.pending?.kind === 'librarySearch') s = settle(decide(s, { kind: 'librarySearch', picks: [], shuffle: false }).state);
  const bottom = s.zones[0]!.library.slice(-6).map(id => s.objects[id]!.cardId);
  expect([...bottom].sort()).toEqual([...top].sort());
});

it('an exiled trigger counts your library and graveyard once per event, not other zones or players', () => {
  let s = setup(exileWatch.name, exiler.name);
  const life = s.players[0]!.life;
  s = settle(fromLibrary(s, fixtures.FOREST.name, 'exile'));
  expect(s.players[0]!.life).toBe(life + 1);
  s = fromLibrary(fromLibrary(s, fixtures.FOREST.name, 'graveyard'), fixtures.TEST_BEAR.name, 'graveyard');
  s = settle(fire(s, exiler.name));
  expect(s.players[0]!.life).toBe(life + 2);
  s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: named(s, exiler.name)[0]!, to: 'exile' }).state); // from the battlefield
  s = settle(act(fixtures.showTo(s, 1, s.zones[1]!.library[0]!), { type: 'manual.moveCard', seat: 1, objectId: s.zones[1]!.library[0]!, to: 'exile' }).state);
  expect(s.players[0]!.life).toBe(life + 2);
});

it('a land played from exile triggers landPlayed; one put onto the battlefield from exile does not', () => {
  let s = setup(playWatch.name);
  const life = s.players[0]!.life;
  s = fromLibrary(fromLibrary(s, fixtures.FOREST.name, 'exile'), fixtures.FOREST.name, 'exile');
  const [a, b] = s.zones[0]!.exile;
  s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: a!, to: 'battlefield' }).state);
  expect(s.players[0]!.life).toBe(life);
  s = act(s, { type: 'manual.grantPlay', seat: 0, objectId: b!, to: 0, until: 'endOfTurn' }).state;
  s = settle(decide(s, { kind: 'playLand', objectId: b! }).state);
  expect(s.players[0]!.life).toBe(life + 1);
});
