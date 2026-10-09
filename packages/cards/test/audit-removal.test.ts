import { describe, expect, it } from 'vitest';
import { objectView, type GameEvent } from '@mtg-runner/engine';
import { act, decide } from '../../engine/test/helpers';
import { cast, onField, put, resolveAll } from './deckGame';
import { game, mana } from './auditGame';

describe.each([
  ['Beast Within', 'Beast', 'G'],
  ['Generous Gift', 'Elephant', 'W'],
] as const)('%s', (name, token, pip) => {
  it.each([false, true])('destroys before creating the token for the current controller (stolen = %s)', stolen => {
    let s = put(put(game([name], ['Forest']), 0, name, 'hand'), 1, 'Forest', 'battlefield');
    const target = onField(s, 'Forest')[0]!;
    s = cast(mana(mana(s, pip, 1), 'C', 2), name);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    if (stolen) s = act(s, { type: 'manual.setController', seat: 0, objectId: target, controller: 0 }).state;
    const events: GameEvent[] = [];
    while (s.pending?.kind === 'priority' && s.stack.length) {
      const r = decide(s, { kind: 'pass' });
      events.push(...r.steps.map(step => step.event));
      s = r.state;
    }
    const destroyed = events.findIndex(e => e.type === 'cardMoved' && e.oldObjectId === target && e.reason === 'destroy');
    const created = events.findIndex(e => e.type === 'cardMoved' && e.from === null && e.to === 'battlefield');
    expect(destroyed).toBeGreaterThanOrEqual(0);
    expect(created).toBeGreaterThan(destroyed);
    const id = onField(s, token)[0]!;
    expect(onField(s, token)).toHaveLength(1);
    expect(objectView(s, id)).toMatchObject({ power: 3, toughness: 3 });
    expect(s.defs[s.cards[s.objects[id]!.cardId]!.oracleId]!.faces[0]!.colors).toEqual(['G']);
    expect(s.objects[id]!.controller).toBe(stolen ? 0 : 1);
  });

  it.each([false, true])('a surviving indestructible target creates a token, an illegal target does not (leaves = %s)', leaves => {
    let s = put(put(game([name], ['Forest']), 0, name, 'hand'), 1, 'Forest', 'battlefield');
    const target = onField(s, 'Forest')[0]!;
    s = act(s, { type: 'manual.addModifier', seat: 0, objectId: target, modifier: { keywords: ['indestructible'], until: 'endOfTurn' } }).state;
    s = cast(mana(mana(s, pip, 1), 'C', 2), name);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    if (leaves) s = act(s, { type: 'manual.moveCard', seat: 0, objectId: target, to: 'hand' }).state;
    s = resolveAll(s);
    expect(onField(s, token)).toHaveLength(leaves ? 0 : 1);
    expect(onField(s, 'Forest')).toHaveLength(leaves ? 0 : 1);
  });
});

describe('Swords to Plowshares', () => {
  it.each([4, -3])('exiles first and uses the last known controller and power (%s)', power => {
    let s = game(['Swords to Plowshares'], ['Segovian Angel']);
    s = put(put(s, 0, 'Swords to Plowshares', 'hand'), 1, 'Segovian Angel', 'battlefield');
    const angel = onField(s, 'Segovian Angel')[0]!;
    s = act(s, { type: 'manual.addModifier', seat: 0, objectId: angel, modifier: { power: power - 1, until: 'endOfTurn' } }).state;
    s = cast(mana(s, 'W', 1), 'Swords to Plowshares');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: angel }] }).state;
    s = act(s, { type: 'manual.setController', seat: 0, objectId: angel, controller: 0 }).state;
    const before = s.players.map(p => p.life);
    s = resolveAll(s);
    expect(onField(s, 'Segovian Angel')).toHaveLength(0);
    expect(s.zones[1]!.exile).toHaveLength(1);
    expect(s.players[0]!.life).toBe(before[0]! + Math.max(0, power));
    expect(s.players[1]!.life).toBe(before[1]);
  });
});
