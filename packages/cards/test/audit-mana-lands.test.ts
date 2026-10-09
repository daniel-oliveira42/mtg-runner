import { describe, expect, it } from 'vitest';
import { project, type GameState } from '@mtg-runner/engine';
import { act } from '../../engine/test/helpers';
import { game } from './auditGame';
import { nextTurn, onField, put } from './deckGame';

const source = (s: GameState, id: number) => project(s, 0).players[0]!.manaSources.find(m => m.objectId === id);

it.each([
  ['Plains', 'W'], ['Island', 'U'], ['Swamp', 'B'], ['Mountain', 'R'], ['Forest', 'G'],
] as const)('%s is served by its basic type, entering untapped and producing one %s', (name, pip) => {
  let s = put(game([name]), 0, name, 'battlefield');
  const id = onField(s, name)[0]!;
  expect(s.objects[id]!.tapped).toBe(false);
  expect(source(s, id)!.mana).toEqual([[pip]]);
  s = act(s, { type: 'manual.produceMana', seat: 0, objectId: id, pips: [pip] }).state;
  expect(s.players[0]!.mana).toEqual({ [pip]: 1 });
  expect(s.objects[id]!.tapped).toBe(true);
});

it.each([
  ['Clifftop Retreat', 'Mountain', 'Plains', ['R', 'W']],
  ['Dragonskull Summit', 'Swamp', 'Mountain', ['B', 'R']],
  ['Glacial Fortress', 'Plains', 'Island', ['W', 'U']],
  ['Rootbound Crag', 'Mountain', 'Forest', ['R', 'G']],
  ['Sulfur Falls', 'Island', 'Mountain', ['U', 'R']],
  ['Sunpetal Grove', 'Forest', 'Plains', ['G', 'W']],
  ['Woodland Cemetery', 'Swamp', 'Forest', ['B', 'G']],
] as const)('%s checks either land type you control, not the opponent', (name, first, second, colors) => {
  let s = game([name, first, second], [first]);
  s = put(put(s, 1, first, 'battlefield'), 0, name, 'battlefield');
  expect(s.objects[onField(s, name)[0]!]!.tapped).toBe(true);
  s = put(put(s, 0, first, 'battlefield'), 0, name, 'battlefield');
  const id = onField(s, name)[1]!;
  expect(s.objects[id]!.tapped).toBe(false);
  expect(source(s, id)!.mana).toEqual([colors]);
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, first).find(id => s.objects[id]!.controller === 0)!, to: 'hand' }).state;
  s = put(put(s, 0, second, 'battlefield'), 0, name, 'battlefield');
  expect(s.objects[onField(s, name)[2]!]!.tapped).toBe(false);
});

describe.each([
  ['Battlefield Forge', ['R', 'W']], ['Brushland', ['G', 'W']], ['Karplusan Forest', ['R', 'G']],
  ['Llanowar Wastes', ['B', 'G']], ['Sulfurous Springs', ['B', 'R']],
  ['Talisman of Conviction', ['R', 'W']], ['Talisman of Creativity', ['U', 'R']],
  ['Talisman of Progress', ['W', 'U']], ['Talisman of Indulgence', ['B', 'R']],
] as const)('%s', (name, colors) => {
  it('produces colorless without damage or either color with one damage', () => {
    const base = put(game([name]), 0, name, 'battlefield');
    const id = onField(base, name)[0]!;
    expect(base.objects[id]!.tapped).toBe(false);
    expect(source(base, id)!.mana).toEqual([['C', ...colors]]);
    for (const pip of ['C', ...colors] as const) {
      const r = act(base, { type: 'manual.produceMana', seat: 0, objectId: id, pips: [pip] });
      expect(r.state.players[0]!.mana).toEqual({ [pip]: 1 });
      expect(r.state.players[0]!.life).toBe(base.players[0]!.life - (pip === 'C' ? 0 : 1));
      expect(r.steps.some(step => step.event.type === 'damageDealt')).toBe(pip !== 'C');
    }
  });
});

it.each([['Deathcap Glade', ['B', 'G']], ['Haunted Ridge', ['B', 'R']]] as const)('%s needs two other lands', (name, colors) => {
  let s = put(game([name, 'Forest']), 1, 'Forest', 'battlefield');
  for (let others = 0; others <= 2; others++) {
    s = put(s, 0, name, 'battlefield');
    const id = onField(s, name)[0]!;
    expect(s.objects[id]!.tapped).toBe(others < 2);
    if (others === 2) expect(source(s, id)!.mana).toEqual([colors]);
    else {
      s = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' }).state;
      s = put(s, 0, 'Forest', 'battlefield');
    }
  }
});

it.each([['Jungle Shrine', ['R', 'G', 'W']], ['Mystic Monastery', ['U', 'R', 'W']]] as const)('%s enters tapped and later produces one of three colors', (name, colors) => {
  let s = put(game([name]), 0, name, 'battlefield');
  const id = onField(s, name)[0]!;
  expect(s.objects[id]!.tapped).toBe(true);
  expect(source(s, id)).toBeUndefined();
  s = nextTurn(s);
  expect(source(s, id)!.mana).toEqual([colors]);
});
