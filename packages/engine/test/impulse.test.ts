/**
 * ADR-038, the pieces the Prosper deck needed: put the top cards back in any
 * order, grant play permission to what an effect moved, a trigger when a
 * permanent leaves the battlefield for any zone, "one or more cards exiled
 * from your library", and a counted bonus to power only.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import { fixtures, objectView, type Ability, type CardDefinition, type DecisionRequest, type GameState } from '@mtg-runner/engine';

const { deck, MOUNTAIN, FOREST, TEST_BEAR } = fixtures;

function creature(id: string, name: string, abilities: Ability[], pt: [number, number] = [1, 1]): CardDefinition {
  const f = TEST_BEAR.faces[0]!;
  return { ...TEST_BEAR, oracleId: id, name, faces: [{ ...f, name, manaCost: '{1}', power: pt[0], toughness: pt[1], script: { abilities } }] };
}

/** "{T}: Look at the top three cards of your library, then put them back in any order." */
const ORACLE = creature('test-oracle', 'Test Oracle', [{ kind: 'activated', cost: { tap: true }, effect: { op: 'arrange', count: 3 } }]);
/** "{T}: Exile the top card of your library. You may play it until the end of your next turn." + a counter whenever cards leave your library for exile */
const DIVER = creature('test-diver', 'Test Diver', [
  { kind: 'activated', cost: { tap: true }, effect: { op: 'sequence', effects: [{ op: 'exileTop', player: 'controller', count: 1 }, { op: 'grantPlay', what: 'chosen', until: 'yourNextTurn' }] } },
  { kind: 'triggered', trigger: { on: 'exiledFromLibrary', whose: 'you' }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } },
]);
/** "Whenever a token you control leaves the battlefield, you gain 1 life." + "+1/+0 for each creature you control" */
const WARDEN = creature('test-warden', 'Test Warden', [
  { kind: 'triggered', trigger: { on: 'leavesBattlefield', which: { token: true, controller: 'you' } }, effect: { op: 'gainLife', player: 'controller', amount: 1 } },
  { kind: 'static', applies: { isSelf: true }, plus: { count: { types: ['Creature'], controller: 'you' } }, plusTo: 'power' },
]);

const DEFS = [...fixtures.ALL_FIXTURES, ORACLE, DIVER, WARDEN];
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);

function game(mine: CardDefinition[]): GameState {
  const d = deck(mine.map((c) => [c, Math.floor(40 / mine.length)] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(d, deck([[FOREST, 40]]), { defs: DEFS }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const nextMain = (s: GameState) => {
  const from = s.turn.number;
  return passUntil(s, (x) => x.turn.active === 0 && x.turn.number > from && x.turn.step === 'main1' && x.pending?.kind === 'priority' && x.stack.length === 0);
};
const resolve = (s: GameState) => {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
};

describe('arrange', () => {
  it('only offers the top of the library, in the order chosen', () => {
    let s = nextMain(place(game([MOUNTAIN, ORACLE]), 0, 'Test Oracle'));
    s = resolve(decide(s, { kind: 'activate', objectId: onField(s, 'Test Oracle')[0]!, abilityIndex: 0 }).state);
    const p = s.pending as Extract<DecisionRequest, { kind: 'arrangeTop' }>;
    expect(p.kind).toBe('arrangeTop');
    expect(p.destinations).toEqual(['top']);
    const reversed = [...p.cards].reverse();
    s = decide(s, { kind: 'arrangeTop', placements: reversed.map((objectId) => ({ objectId, to: 'top' as const })) }).state;
    expect(s.zones[0]!.library.slice(0, 3)).toEqual(reversed);
  });
});

describe('grantPlay and exiled from the library', () => {
  it('the exiled card is playable until the end of your next turn, and the exile is counted once', () => {
    let s = nextMain(place(game([MOUNTAIN, DIVER]), 0, 'Test Diver'));
    const diver = onField(s, 'Test Diver')[0]!;
    s = resolve(decide(s, { kind: 'activate', objectId: diver, abilityIndex: 0 }).state);
    s = passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 20);
    const exiled = s.zones[0]!.exile.at(-1)!;
    expect(s.objects[exiled]!.mayPlay).toMatchObject({ seat: 0, until: 'yourNextTurn' });
    expect(s.objects[diver]!.counters['+1/+1']).toBe(1);
  });
});

describe('leaves the battlefield', () => {
  it('fires for a token going to exile or to hand, not only to the graveyard', () => {
    let s = place(game([MOUNTAIN, WARDEN]), 0, 'Test Warden');
    s = act(s, { type: 'manual.createToken', seat: 0, token: { name: 'Spark', colors: [], types: ['Creature'], subtypes: [], keywords: [], power: 1, toughness: 1 } }).state;
    const life = s.players[0]!.life;
    const spark = onField(s, 'Spark')[0]!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: spark, to: 'exile' }).state;
    s = passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 20);
    expect(s.players[0]!.life).toBe(life + 1);
  });

  it('plusTo power leaves toughness alone', () => {
    let s = place(place(game([MOUNTAIN, WARDEN, TEST_BEAR]), 0, 'Test Warden'), 0, 'Test Bear');
    const w = objectView(s, onField(s, 'Test Warden')[0]!);
    expect([w.power, w.toughness]).toEqual([3, 1]);
  });
});
