import { expect, it } from 'vitest';
import { findInHand, fixtures, objectView, type CardDefinition } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, start, twoPlayerConfig } from './helpers';

const returned: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-returned', name: 'Test Returned',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Returned', manaCost: '{X}{3}', oracleText: '' }],
};
const spell: CardDefinition = { ...fixtures.TEST_BOLT, oracleId: 'test-return-cost', name: 'Test Return Cost',
  faces: [{ ...fixtures.TEST_BOLT.faces[0]!, name: 'Test Return Cost', manaCost: '{0}', oracleText: '',
    script: { abilities: [{ kind: 'spell', targets: [{ kind: 'object', selector: { zone: 'graveyard', types: ['Creature'] } }],
      effect: { op: 'sequence', effects: [
        { op: 'move', what: { target: 0 }, to: 'battlefield' },
        { op: 'optional', prompt: 'Continue?', then: { op: 'gainLife', player: 'controller', amount: 0 } },
        { op: 'loseLife', player: 'controller', amount: { manaValueOf: { target: 0 } } },
      ] },
    }] },
  }],
};

it('preserves a moved target mana value across a serialized paused resolution, with X zero in the graveyard', () => {
  const cards = fixtures.deck([[spell, 20], [returned, 20]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [spell, returned] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  const id = [...s.zones[1]!.hand, ...s.zones[1]!.library].find(o => objectView(s, o).name === returned.name)!;
  s = act(s, { type: 'manual.moveCard', seat: 1, objectId: id, to: 'graveyard' }).state;
  const target = s.zones[1]!.graveyard[0]!;
  s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, spell.name)! }).state;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
  const life = s.players[0]!.life;
  s = passUntil(s, x => x.pending?.kind === 'optional');
  expect(s.objects[target]).toBeUndefined();
  expect(s.players[0]!.life).toBe(life);
  s = JSON.parse(JSON.stringify(s));
  s = decide(s, { kind: 'optional', accept: false }).state;
  expect(s.players[0]!.life).toBe(life - 3);
});
