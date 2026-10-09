import { expect, it } from 'vitest';
import { fixtures, type CardDefinition, type Selector, type TokenSpec } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const ownCreatures: Selector = { types: ['Creature'], controller: 'you' };
const token: TokenSpec = { name: 'Test Seed', colors: ['G'], types: ['Creature'], subtypes: ['Plant'],
  power: 0, toughness: 0, keywords: [], script: { abilities: [
    { kind: 'entersWithCounters', counter: '+1/+1', count: 2 },
    { kind: 'triggered', trigger: { on: 'countersAdded', which: 'self', counter: '+1/+1', by: 'you' },
      effect: { op: 'draw', player: 'controller', count: 1 } },
  ] },
};
const maker: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-seed-grower', name: 'Test Seed Grower',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Seed Grower', oracleText: '', script: { abilities: [
    { kind: 'entersWithCounters', counter: '+1/+1', count: { count: ownCreatures }, applies: { ...ownCreatures, excludeSelf: true } },
    { kind: 'activated', cost: {}, effect: { op: 'createToken', player: 'controller', token, count: 2 } },
  ] } }],
};

it('tokens get their own and external entry counters before SBAs, using the battlefield before the whole batch', () => {
  const cards = fixtures.deck([[maker, 40]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [maker] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = place(s, 0, maker.name);
  const source = s.battlefield[0]!;
  const initialHand = s.zones[0]!.hand.length;
  for (const [batch, expected] of [[1, 3], [2, 5]] as const) {
    s = decide(s, { kind: 'activate', objectId: source, abilityIndex: 1 }).state;
    const before = new Set(s.battlefield);
    const entryCounters: number[] = [];
    while (s.pending?.kind === 'priority' && s.stack.length > 0) {
      const r = decide(s, { kind: 'pass' });
      for (const step of r.steps) {
        if (step.event.type === 'cardMoved' && step.event.reason === 'token') {
          entryCounters.push(step.state.objects[step.event.newObjectId]!.counters['+1/+1'] ?? 0);
        }
      }
      s = r.state;
    }
    expect(entryCounters).toEqual([expected, expected]);
    s = passUntil(s, x => x.pending?.kind === 'priority' && x.stack.length === 0);
    const created = s.battlefield.filter(id => !before.has(id));
    expect(created).toHaveLength(2);
    for (const id of created) expect(s.objects[id]!.counters['+1/+1']).toBe(expected);
    expect(s.zones[0]!.hand).toHaveLength(initialHand + 2 * batch);
  }
  const beforeCopies = new Set(s.battlefield);
  const original = s.battlefield.find(id => id !== source)!;
  s = act(s, { type: 'manual.copyToken', seat: 0, objectId: original, count: 2 }).state;
  const copies = s.battlefield.filter(id => !beforeCopies.has(id));
  expect(copies).toHaveLength(2);
  // Own two plus five already-controlled creatures; existing counters are not copied.
  for (const id of copies) expect(s.objects[id]!.counters['+1/+1']).toBe(7);
});
