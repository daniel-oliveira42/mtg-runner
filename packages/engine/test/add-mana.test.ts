import { expect, it } from 'vitest';
import { findInHand, fixtures, parseManaCost, planPayment, project, type CardDefinition, type Effect } from '@mtg-runner/engine';
import { atStep, decide, passUntil, start, twoPlayerConfig } from './helpers';

function grant(effect: Effect): CardDefinition {
  return { ...fixtures.TEST_BOLT, oracleId: 'test-pool-grant', name: 'Test Pool Grant',
    faces: [{ ...fixtures.TEST_BOLT.faces[0]!, name: 'Test Pool Grant', oracleText: '', manaCost: '{0}',
      script: { abilities: [{ kind: 'spell', effect }] },
    }],
  };
}

it('a resolving effect credits a bot pool, emits public mana events and supports the usual payment', () => {
  const def = grant({ op: 'addMana', player: 'controller', pip: 'R', amount: 2 });
  const cards = fixtures.deck([[def, 40]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [...fixtures.ALL_FIXTURES, def],
    players: [{ name: 'A', deck: cards, manualAllowed: false }, { name: 'B', deck: cards, manualAllowed: false }],
  })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, def.name)! }).state;
  expect(s.players[0]!.mana).toBeUndefined();
  s = decide(s, { kind: 'pass' }).state;
  const resolved = decide(s, { kind: 'pass' });
  s = resolved.state;
  expect(resolved.steps.map(x => x.event)).toContainEqual({ type: 'manaChanged', seat: 0, pip: 'R', delta: 2, total: 2 });
  expect(project(s, 1).players[0]!.mana).toEqual({ R: 2 });
  expect(planPayment(s, 0, parseManaCost('{1}{R}'))).toEqual([]);
  expect(s.players[1]!.mana).toBeUndefined();
  s = passUntil(s, x => x.turn.step !== 'main1');
  expect(s.players[0]!.mana).toBeUndefined();
});

it('amounts are evaluated on resolution, zero adds nothing, and each player gets their own pool', () => {
  const def = grant({ op: 'sequence', effects: [
    { op: 'addMana', player: 'each', pip: 'C', amount: 'opponents' },
    { op: 'addMana', player: 'controller', pip: 'B', amount: 0 },
  ] });
  const cards = fixtures.deck([[def, 40]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [def] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, def.name)! }).state;
  s = passUntil(s, x => x.stack.length === 0);
  expect(s.players.map(p => p.mana)).toEqual([{ C: 1 }, { C: 1 }]);
});
