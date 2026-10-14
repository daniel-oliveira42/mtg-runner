import { describe, expect, it } from 'vitest';
import { fixtures, type GameState } from '@mtg-runner/engine';
import { act, decide, passUntil } from '../../engine/test/helpers';
import { activate, game, mana } from './auditGame';
import { cast, nameOf, onField, put } from './deckGame';

const passAll = (s: GameState) => {
  for (let i = 0; i < 50 && s.pending; i++) {
    if (s.pending.kind === 'priority' && s.stack.length === 0) break;
    if (s.pending.kind === 'order') s = decide(s, { kind: 'order', order: s.pending.items.map(x => x.id) }).state;
    else if (s.pending.kind === 'optional') s = decide(s, { kind: 'optional', accept: true }).state;
    else s = decide(s, { kind: 'pass' }).state;
  }
  return s;
};
/** Leaves only `keep` in seat 0's library, in that order from the top. */
function stackLibrary(s: GameState, keep: string[]): GameState {
  for (const id of [...s.zones[0]!.library]) if (!keep.includes(nameOf(s, id))) s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'exile' }).state;
  return s;
}

it('The Gitrog Monster draws once when one mill puts several lands into the graveyard', () => {
  let s = game(['The Gitrog Monster', 'Aftermath Analyst', 'Forest', 'Swamp']);
  s = put(s, 0, 'The Gitrog Monster', 'battlefield');
  s = put(s, 0, 'Aftermath Analyst', 'hand');
  s = stackLibrary(s, ['Forest', 'Swamp']);
  const hand = s.zones[0]!.hand.length;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.hand.find(id => nameOf(s, id) === 'Aftermath Analyst')!, to: 'battlefield' }).state;
  s = passAll(s);
  expect(s.zones[0]!.graveyard.filter(id => ['Forest', 'Swamp'].includes(nameOf(s, id)))).toHaveLength(3);
  expect(s.zones[0]!.hand.length).toBe(hand - 1 + 1);
});

it('The Gitrog Monster draws again for lands put into the graveyard by a separate event', () => {
  let s = game(['The Gitrog Monster', 'Forest', 'Swamp']);
  s = put(s, 0, 'The Gitrog Monster', 'battlefield');
  const hand = s.zones[0]!.hand.length;
  for (const name of ['Forest', 'Swamp']) {
    const id = s.zones[0]!.library.find(o => nameOf(s, o) === name)!;
    s = passAll(act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' }).state);
  }
  expect(s.zones[0]!.hand.length).toBe(hand + 2);
});

it("Amzu makes one Insect with counters equal to the greatest mana value among the cards that left together", () => {
  let s = game(["Amzu, Swarm's Hunger", 'Scavenger Grounds', 'Forest', 'Bloodghast', 'Gray Merchant of Asphodel']);
  s = put(s, 0, "Amzu, Swarm's Hunger", 'battlefield');
  s = put(s, 0, 'Scavenger Grounds', 'battlefield');
  for (const name of ['Forest', 'Bloodghast', 'Gray Merchant of Asphodel']) s = put(s, 0, name, 'graveyard');
  s = mana(s, 'C', 2);
  s = activate(s, onField(s, 'Scavenger Grounds')[0]!, 1);
  s = passAll(s);
  expect(s.zones[0]!.graveyard).toEqual([]);
  const insects = s.battlefield.filter(id => nameOf(s, id) === 'Insect');
  expect(insects).toHaveLength(1);
  expect(s.objects[insects[0]!]!.counters['+1/+1']).toBe(5);
});

it('Amzu is a "you may": declining makes no Insect', () => {
  let s = game(["Amzu, Swarm's Hunger", 'Bloodghast']);
  s = put(put(s, 0, "Amzu, Swarm's Hunger", 'battlefield'), 0, 'Bloodghast', 'graveyard');
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.graveyard[0]!, to: 'hand' }).state;
  while (s.pending?.kind === 'priority' && s.stack.length) s = decide(s, { kind: 'pass' }).state;
  expect(s.pending?.kind).toBe('optional');
  s = decide(s, { kind: 'optional', accept: false }).state;
  expect(s.battlefield.filter(id => nameOf(s, id) === 'Insect')).toEqual([]);
});

describe('Endrek Sahr, Master Breeder', () => {
  const ENDREK = 'Endrek Sahr, Master Breeder';
  const castMerchant = (s: GameState) => {
    s = mana(mana(put(s, 0, 'Gray Merchant of Asphodel', 'hand'), 'B', 2), 'C', 3);
    return cast(s, 'Gray Merchant of Asphodel');
  };
  const resolveOne = (s: GameState) => {
    const top = s.stack.at(-1)!.stackId;
    while (s.pending?.kind === 'priority' && s.stack.some(i => i.stackId === top)) s = decide(s, { kind: 'pass' }).state;
    return s;
  };
  const thrulls = (s: GameState) => s.battlefield.filter(id => nameOf(s, id) === 'Thrull').length;

  it('seven Thrulls is its own trigger on the stack, after the tokens and with a response window', () => {
    let s = put(game([ENDREK, 'Gray Merchant of Asphodel']), 0, ENDREK, 'battlefield');
    s = passAll(castMerchant(s));
    expect(thrulls(s)).toBe(5);
    s = resolveOne(castMerchant(s)); // the cast trigger
    expect(thrulls(s)).toBe(10);
    expect(onField(s, ENDREK)).toHaveLength(1);
    expect(s.stack.at(-1)).toMatchObject({ kind: 'triggered', name: ENDREK });
    s = resolveOne(s);
    expect(onField(s, ENDREK)).toEqual([]);
  });

  it('a state trigger does not fire again while one is waiting', () => {
    let s = put(game([ENDREK, 'Gray Merchant of Asphodel']), 0, ENDREK, 'battlefield');
    s = resolveOne(castMerchant(passAll(castMerchant(s))));
    expect(s.stack.filter(i => i.name === ENDREK)).toHaveLength(1);
  });
});

it.each([true, false])('The Gitrog Monster upkeep: sacrifice a land (%s) or Gitrog itself', sacrificeLand => {
  let s = game(['The Gitrog Monster', 'Forest']);
  s = put(put(s, 0, 'The Gitrog Monster', 'battlefield'), 0, 'Forest', 'battlefield');
  s = passUntil(s, x => x.pending?.kind === 'optional');
  expect(s.turn.step).toBe('upkeep');
  s = decide(s, { kind: 'optional', accept: sacrificeLand }).state;
  s = passAll(s);
  expect(onField(s, 'Forest')).toHaveLength(sacrificeLand ? 0 : 1);
  expect(onField(s, 'The Gitrog Monster')).toHaveLength(sacrificeLand ? 1 : 0);
});
