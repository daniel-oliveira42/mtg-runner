import { expect, it } from 'vitest';
import { fixtures, matchesSelector, objectView, type GameState, type Selector } from '@mtg-runner/engine';
import { act, atStep, passUntil, start, twoPlayerConfig } from './helpers';

// TEST_BEAR has mana value 2; Forest is a permanent card, an instant is not.
const sel: Selector = { zone: 'graveyard', controller: 'you', types: ['Creature'], maxManaValueGraveyardCount: { types: ['Creature', 'Land'] } };

function setup(): GameState {
  const deck = fixtures.deck([[fixtures.TEST_BEAR, 10], [fixtures.FOREST, 10], [fixtures.TEST_GLIMPSE, 10]]);
  return passUntil(start(twoPlayerConfig(deck, deck, { defs: [...fixtures.ALL_FIXTURES] })).state, atStep(0, 'main1'));
}
function bury(s: GameState, seat: number, name: string): GameState {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library].find(o => objectView(s, o).name === name)!;
  return act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'graveyard' }).state;
}
const bear = (s: GameState) => s.zones[0]!.graveyard.find(id => objectView(s, id).name === fixtures.TEST_BEAR.name)!;

it('counts only matching cards in your own graveyard, the candidate itself included', () => {
  let s = bury(bury(setup(), 0, fixtures.TEST_BEAR.name), 0, fixtures.TEST_GLIMPSE.name);
  s = bury(bury(s, 1, fixtures.FOREST.name), 1, fixtures.FOREST.name);
  expect(matchesSelector(s, bear(s), sel, 0, null)).toBe(false); // 1 < 2: the instant and the opponent's lands don't count
  s = bury(s, 0, fixtures.FOREST.name);
  expect(matchesSelector(s, bear(s), sel, 0, null)).toBe(true); // bear + Forest = 2
});
