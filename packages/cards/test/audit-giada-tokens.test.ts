import { expect, it } from 'vitest';
import { objectView } from '@mtg-runner/engine';
import { act, decide } from '../../engine/test/helpers';
import { game, mana } from './auditGame';
import { cast, onField, put, resolveAll } from './deckGame';

it.each([1, 2])('Giada gives each of %i simultaneous Angels counters for the Angels already present', x => {
  let s = game(['Giada, Font of Hope', 'Segovian Angel', 'Entreat the Angels']);
  s = put(put(s, 0, 'Giada, Font of Hope', 'battlefield'), 0, 'Segovian Angel', 'battlefield');
  expect(s.objects[onField(s, 'Giada, Font of Hope')[0]!]!.counters).toEqual({});
  expect(s.objects[onField(s, 'Segovian Angel')[0]!]!.counters['+1/+1']).toBe(1);
  s = put(mana(mana(s, 'W', 3), 'C', x * 2), 0, 'Entreat the Angels', 'hand');
  s = cast(s, 'Entreat the Angels');
  s = decide(s, { kind: 'chooseX', x }).state;
  s = resolveAll(s);
  const tokens = s.battlefield.filter(id => s.cards[s.objects[id]!.cardId]!.isToken);
  expect(tokens).toHaveLength(x);
  for (const id of tokens) {
    expect(s.objects[id]!.counters['+1/+1']).toBe(2);
    expect(objectView(s, id)).toMatchObject({ power: 6, toughness: 6 });
  }
});

it('Giada does not add counters to a non-Angel or an opponent Angel token', () => {
  let s = put(game(['Giada, Font of Hope', 'Entreat the Angels']), 0, 'Giada, Font of Hope', 'battlefield');
  const angel = { name: 'Angel', colors: ['W'] as const, types: ['Creature'] as const, subtypes: ['Angel'], power: 4, toughness: 4, keywords: ['flying'] };
  s = act(s, { type: 'manual.createToken', seat: 0, controller: 1, token: { ...angel, colors: ['W'], types: ['Creature'] } }).state;
  s = act(s, { type: 'manual.createToken', seat: 0, token: { ...angel, colors: ['W'], types: ['Creature'], subtypes: ['Soldier'], name: 'Soldier' } }).state;
  for (const id of s.battlefield.filter(id => s.cards[s.objects[id]!.cardId]!.isToken)) expect(s.objects[id]!.counters).toEqual({});
});
