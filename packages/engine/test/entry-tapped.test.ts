import { expect, it } from 'vitest';
import { fixtures, findInHand, objectView, type CardDefinition } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const fetch: CardDefinition = { ...fixtures.TEST_BOLT, oracleId: 'test-tapped-fetch', name: 'Test Tapped Fetch',
  faces: [{ ...fixtures.TEST_BOLT.faces[0]!, name: 'Test Tapped Fetch', manaCost: '{0}', oracleText: '',
    script: { abilities: [{ kind: 'spell', effect: {
      op: 'searchLibrary', filter: { types: ['Land'] }, count: 1, to: 'battlefield', tapped: true,
    } }] },
  }],
};

it.each([fixtures.TEST_SHOCKLAND, fixtures.TEST_SNARL])('preserves forced tapped entry for $name through its choice and a serialized state', land => {
  const cards = fixtures.deck([[fetch, 12], [land, 14], [fixtures.MOUNTAIN, 14]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [fetch, land, fixtures.MOUNTAIN] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  const mountain = s.zones[0]!.library.find(id => objectView(s, id).name === 'Mountain')!;
  s = act(fixtures.showTo(s, 0, mountain), { type: 'manual.moveCard', seat: 0, objectId: mountain, to: 'hand' }).state;
  s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, fetch.name)! }).state;
  s = passUntil(s, x => x.pending?.kind === 'librarySearch');
  if (s.pending?.kind !== 'librarySearch') throw new Error('missing search');
  const pick = s.pending.candidates.find(id => objectView(s, id).name === land.name)!;
  s = decide(s, { kind: 'librarySearch', picks: [{ objectId: pick, to: 'battlefield' }], shuffle: false }).state;
  s = JSON.parse(JSON.stringify(s));
  // A refreshed decision must retain the entering effect's instruction too.
  s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: 1 }).state;
  if (s.pending?.kind !== 'enterUntapped') throw new Error('missing entry choice');
  const id = s.pending.objectId;
  const how = land === fixtures.TEST_SHOCKLAND ? 'payLife' as const : { reveal: s.pending.reveal![0]! };
  const life = s.players[0]!.life;
  const r = decide(s, { kind: 'enterUntapped', with: how });
  expect(r.state.objects[id]!.tapped).toBe(true);
  expect(r.state.players[0]!.life).toBe(life - (how === 'payLife' ? 2 : 0));
  expect(r.steps.some(step => step.event.type === 'tapped' && !step.event.tapped)).toBe(false);
});

it('an opposing entry rule is applied before a pay-life choice and survives removal of its source', () => {
  const lock: CardDefinition = { ...fixtures.TEST_BEAR, oracleId: 'test-entry-lock', name: 'Test Entry Lock',
    faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Entry Lock', oracleText: '',
      script: { abilities: [{ kind: 'opponentsEnterTapped', types: ['Creature'] }] },
    }],
  };
  const land: CardDefinition = { ...fixtures.TEST_SHOCKLAND, oracleId: 'test-living-gate', name: 'Test Living Gate',
    faces: [{ ...fixtures.TEST_SHOCKLAND.faces[0]!, name: 'Test Living Gate', oracleText: '', types: ['Creature', 'Land'], power: 1, toughness: 1 }],
  };
  const cards = fixtures.deck([[lock, 20], [land, 20]]);
  let s = start(twoPlayerConfig(cards, cards, { defs: [lock, land] })).state;
  s = passUntil(s, atStep(0, 'main1'));
  s = place(s, 0, lock.name);
  const source = s.battlefield[0]!;
  s = place(s, 1, land.name);
  if (s.pending?.kind !== 'enterUntapped') throw new Error('missing entry choice');
  const first = s.pending.objectId;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: source, to: 'hand' }).state;
  s = decide(s, { kind: 'enterUntapped', with: 'payLife' }).state;
  expect(s.objects[first]!.tapped).toBe(true);
  s = place(s, 1, land.name);
  if (s.pending?.kind !== 'enterUntapped') throw new Error('missing entry choice');
  const second = s.pending.objectId;
  s = decide(s, { kind: 'enterUntapped', with: 'payLife' }).state;
  expect(s.objects[second]!.tapped).toBe(false);
});
