import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const guide: CardDefinition = {
  ...fixtures.TEST_BEAR, oracleId: 'test-small-guide', name: 'Test Small Guide',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Small Guide', oracleText: '', power: 0,
    script: { abilities: [{ kind: 'activated', cost: {},
      targets: [{ kind: 'object', selector: { types: ['Creature'], maxPower: 2 } }],
      effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, flags: ['unblockable'] },
    }] },
  }],
};

it('maxPower targets include negative power, but exclude a creature that grows over the limit', () => {
  let s = start(twoPlayerConfig(fixtures.deck([[guide, 20], [fixtures.TEST_BEAR, 20]]), fixtures.deck([[fixtures.FOREST, 40]]), {
    defs: [...fixtures.ALL_FIXTURES, guide],
  })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = place(place(s, 0, 'Test Small Guide'), 0, 'Test Bear');
  const source = s.battlefield.find(id => objectView(s, id).name === 'Test Small Guide')!;
  const bear = s.battlefield.find(id => objectView(s, id).name === 'Test Bear')!;
  s = act(s, { type: 'manual.addModifier', seat: 0, objectId: bear, modifier: { power: -5, until: 'endOfTurn' } }).state;
  s = decide(s, { kind: 'activate', objectId: source, abilityIndex: 0 }).state;
  expect(s.pending).toMatchObject({ kind: 'targets', legal: [expect.arrayContaining([{ kind: 'object', objectId: bear }])] });
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: bear }] }).state;
  s = act(s, { type: 'manual.addModifier', seat: 0, objectId: bear, modifier: { power: 6, until: 'endOfTurn' } }).state;
  s = passUntil(s, x => x.stack.length === 0);
  expect(s.objects[bear]!.modifiers.some(m => m.flags?.includes('unblockable'))).toBe(false);
});
