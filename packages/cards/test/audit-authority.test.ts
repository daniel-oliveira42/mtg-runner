import { expect, it } from 'vitest';
import { act } from '../../engine/test/helpers';
import { game } from './auditGame';
import { onField, put, resolveAll } from './deckGame';

it('Authority applies before priority; its separate life trigger never taps a creature again', () => {
  let s = put(game(['Authority of the Consuls'], ['Segovian Angel', 'Forest']), 0, 'Authority of the Consuls', 'battlefield');
  const life = s.players[0]!.life;
  s = put(s, 1, 'Segovian Angel', 'battlefield');
  const angel = onField(s, 'Segovian Angel')[0]!;
  expect(s.objects[angel]!.tapped).toBe(true);
  expect(s.players[0]!.life).toBe(life);
  expect(s.stack).toHaveLength(1);
  s = act(s, { type: 'manual.tap', seat: 1, objectId: angel, tapped: false }).state;
  s = resolveAll(s);
  expect(s.objects[angel]!.tapped).toBe(false);
  expect(s.players[0]!.life).toBe(life + 1);
});

it('Authority affects opposing creature tokens, but not your creatures or opposing lands', () => {
  let s = put(game(['Authority of the Consuls', 'Segovian Angel'], ['Forest']), 0, 'Authority of the Consuls', 'battlefield');
  const life = s.players[0]!.life;
  s = put(put(s, 0, 'Segovian Angel', 'battlefield'), 1, 'Forest', 'battlefield');
  expect(s.objects[onField(s, 'Segovian Angel')[0]!]!.tapped).toBe(false);
  expect(s.objects[onField(s, 'Forest')[0]!]!.tapped).toBe(false);
  expect(s.stack).toHaveLength(0);
  const r = act(s, { type: 'manual.createToken', seat: 1, token: { name: 'Angel', colors: ['W'], types: ['Creature'], subtypes: ['Angel'], power: 4, toughness: 4, keywords: ['flying'] } });
  const entry = r.steps.find(step => step.event.type === 'cardMoved' && step.event.reason === 'token')!;
  if (entry.event.type !== 'cardMoved') throw new Error('missing token entry');
  expect(entry.state.objects[entry.event.newObjectId]!.tapped).toBe(true);
  s = resolveAll(r.state);
  expect(s.players[0]!.life).toBe(life + 1);
});

it('removing Authority leaves an already queued life trigger, but stops affecting future entries', () => {
  let s = put(game(['Authority of the Consuls'], ['Segovian Angel']), 0, 'Authority of the Consuls', 'battlefield');
  const life = s.players[0]!.life;
  s = put(s, 1, 'Segovian Angel', 'battlefield');
  const first = onField(s, 'Segovian Angel')[0]!;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Authority of the Consuls')[0]!, to: 'graveyard' }).state;
  s = resolveAll(s);
  expect(s.players[0]!.life).toBe(life + 1);
  s = put(s, 1, 'Segovian Angel', 'battlefield');
  const second = onField(s, 'Segovian Angel').find(id => id !== first)!;
  expect(s.objects[first]!.tapped).toBe(true);
  expect(s.objects[second]!.tapped).toBe(false);
  expect(s.stack).toHaveLength(0);
});
