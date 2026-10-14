import { expect, it } from 'vitest';
import { fixtures, type GameState } from '@mtg-runner/engine';
import { act, decide, passUntil } from '../../engine/test/helpers';
import { activate, game, mana } from './auditGame';
import { nameOf, onField, put } from './deckGame';
import { token } from '../src/decks/shared';

const settle = (s: GameState, accept = true) => {
  for (let i = 0; i < 60 && s.pending; i++) {
    if (s.pending.kind === 'priority' && s.stack.length === 0 && s.triggerBatches.length === 0) break;
    if (s.pending.kind === 'order') s = decide(s, { kind: 'order', order: s.pending.items.map(x => x.id) }).state;
    else if (s.pending.kind === 'optional') s = decide(s, { kind: 'optional', accept }).state;
    else if (s.pending.kind === 'librarySearch') s = decide(s, { kind: 'librarySearch', picks: [], shuffle: false }).state;
    else s = decide(s, { kind: 'pass' }).state;
  }
  return s;
};
const plusOnes = (s: GameState, id: number) => s.objects[id]!.counters['+1/+1'] ?? 0;

it('Dreadhorde Invasion amasses onto one chosen Army, not onto each', () => {
  // 1/1 so the state-based actions leave them alone before the counters
  const army = token('Zombie Army', ['B'], [1, 1], ['Zombie', 'Army']);
  let s = put(game(['Dreadhorde Invasion']), 0, 'Dreadhorde Invasion', 'battlefield');
  s = act(s, { type: 'manual.createToken', seat: 0, token: army }).state;
  s = act(s, { type: 'manual.createToken', seat: 0, token: army }).state;
  const armies = onField(s, 'Zombie Army');
  s = passUntil(s, x => x.turn.active === 0 && x.turn.step === 'upkeep' && x.stack.length > 0 && x.pending?.kind === 'priority');
  s = decide(s, { kind: 'pass' }).state;
  s = passUntil(s, x => x.pending?.kind !== 'priority' || x.stack.length === 0);
  if (s.pending?.kind !== 'chooseObjects') throw new Error('missing Army choice');
  expect([...s.pending.candidates].sort()).toEqual([...armies].sort());
  s = decide(s, { kind: 'chooseObjects', objectIds: [armies[1]!] }).state;
  expect(armies.map(id => plusOnes(s, id))).toEqual([0, 1]);
});

it('Dreadhorde Invasion with no Army creates one and puts the counter on it without asking', () => {
  let s = put(game(['Dreadhorde Invasion']), 0, 'Dreadhorde Invasion', 'battlefield');
  s = passUntil(s, x => x.turn.active === 0 && x.turn.step === 'upkeep' && x.stack.length > 0 && x.pending?.kind === 'priority');
  s = settle(s);
  const armies = onField(s, 'Zombie Army');
  expect(armies).toHaveLength(1);
  expect(plusOnes(s, armies[0]!)).toBe(1);
});

it('Prosper makes a Treasure for a land played from exile, not for one put onto the battlefield from exile', () => {
  let s = put(put(game(['Prosper, Tome-Bound', 'Mountain']), 0, 'Prosper, Tome-Bound', 'battlefield'), 0, 'Mountain', 'hand');
  const [a, b] = s.zones[0]!.library.filter(id => nameOf(s, id) === 'Mountain');
  s = act(fixtures.showTo(s, 0, a!), { type: 'manual.moveCard', seat: 0, objectId: a!, to: 'exile' }).state;
  s = act(fixtures.showTo(s, 0, b!), { type: 'manual.moveCard', seat: 0, objectId: b!, to: 'exile' }).state;
  const [ea, eb] = s.zones[0]!.exile;
  s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: ea!, to: 'battlefield' }).state);
  expect(onField(s, 'Treasure')).toEqual([]);
  s = act(s, { type: 'manual.grantPlay', seat: 0, objectId: eb!, to: 0, until: 'endOfTurn' }).state;
  s = settle(decide(s, { kind: 'playLand', objectId: eb! }).state);
  expect(onField(s, 'Treasure')).toHaveLength(1);
});

it('Laelia gets one counter when cards are exiled from your graveyard, once per event', () => {
  let s = game(['Laelia, the Blade Reforged', 'Scavenger Grounds', 'Forest', 'Bloodghast']);
  s = put(put(s, 0, 'Laelia, the Blade Reforged', 'battlefield'), 0, 'Scavenger Grounds', 'battlefield');
  for (const n of ['Forest', 'Bloodghast']) s = put(s, 0, n, 'graveyard');
  const laelia = onField(s, 'Laelia, the Blade Reforged')[0]!;
  s = settle(activate(mana(s, 'C', 2), onField(s, 'Scavenger Grounds')[0]!, 1));
  expect(s.zones[0]!.graveyard).toEqual([]);
  expect(plusOnes(s, laelia)).toBe(1);
});

it("Boromir puts the rest on the bottom in a random order", () => {
  let s = game(["Boromir, Gondor's Hope", 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains']);
  s = put(s, 0, "Boromir, Gondor's Hope", 'hand');
  const top = s.zones[0]!.library.slice(0, 6).map(id => s.objects[id]!.cardId);
  const boromir = s.zones[0]!.hand.find(id => nameOf(s, id) === "Boromir, Gondor's Hope")!;
  s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: boromir, to: 'battlefield' }).state);
  const bottom = s.zones[0]!.library.slice(-6).map(id => s.objects[id]!.cardId);
  expect([...bottom].sort()).toEqual([...top].sort());
  // Deterministic seed: the old code kept the looked-at order exactly.
  expect(bottom).not.toEqual(top);
});
