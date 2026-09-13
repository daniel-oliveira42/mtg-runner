/**
 * ADR-040, the pieces the Giada deck needed: "whenever you gain life" (with
 * how much), life lost this turn, life and starting life as amounts, a sum,
 * toughness as an amount, and "nonblack".
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import { fixtures, objectView, type Ability, type CardDefinition, type GameState } from '@mtg-runner/engine';

const { deck, PLAINS, FOREST, MOUNTAIN, TEST_BEAR, TEST_BOLT } = fixtures;

function creature(id: string, name: string, abilities: Ability[], extra: Partial<CardDefinition['faces'][number]> = {}): CardDefinition {
  const f = TEST_BEAR.faces[0]!;
  return { ...TEST_BEAR, oracleId: id, name, faces: [{ ...f, name, manaCost: '{1}', power: 1, toughness: 1, script: { abilities }, ...extra }] };
}

/** "Whenever you gain life, put that many +1/+1 counters on this." + lifelink */
const CHOIR = creature('test-choir', 'Test Choir', [{ kind: 'triggered', trigger: { on: 'lifeGained', whose: 'you' }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 'eventAmount' } }], { keywords: ['lifelink'] });
/** "{T}: You gain life equal to this creature's toughness." */
const WELL = creature('test-well', 'Test Well', [{ kind: 'activated', cost: { tap: true }, effect: { op: 'gainLife', player: 'controller', amount: { toughnessOf: 'self' } } }], { toughness: 3 });
/** "Other nonblack creatures you control get +1/+1 as long as you have at least 2 life more than your starting life total." */
const SAINT = creature('test-saint', 'Test Saint', [
  { kind: 'static', applies: { types: ['Creature'], controller: 'you', notColors: ['B'], excludeSelf: true }, power: 1, toughness: 1, condition: { kind: 'compare', left: 'life', op: '>=', right: { sum: ['startingLife', 2] } } },
]);

const DEFS = [...fixtures.ALL_FIXTURES, CHOIR, WELL, SAINT];
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
function game(mine: CardDefinition[], theirs: CardDefinition[] = [FOREST]): GameState {
  const d = (cards: CardDefinition[]) => deck(cards.map((c) => [c, Math.floor(40 / cards.length)] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(d(mine), d(theirs), { defs: DEFS }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 50);

describe('lifeGained', () => {
  it('triggers with how much was gained, and not for the table adjusting life by hand', () => {
    let s = place(place(game([PLAINS, CHOIR, WELL]), 0, 'Test Choir'), 0, 'Test Well');
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    const choir = onField(s, 'Test Choir')[0]!;
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: 5 }).state;
    expect(settle(s).objects[choir]!.counters['+1/+1'] ?? 0).toBe(0);
    s = settle(decide(s, { kind: 'activate', objectId: onField(s, 'Test Well')[0]!, abilityIndex: 0 }).state);
    expect(s.objects[choir]!.counters['+1/+1']).toBe(3);
    expect(s.players[0]!.lifeGainedThisTurn).toBe(3);
  });
});

describe('life lost this turn', () => {
  it('counts damage, not hand adjustments, and resets with the turn', () => {
    let s = place(game([MOUNTAIN, TEST_BOLT]), 0, 'Mountain');
    const bolt = [...s.zones[0]!.hand, ...s.zones[0]!.library].find((id) => objectView(s, id).name === 'Test Bolt')!;
    if (!s.zones[0]!.hand.includes(bolt)) s = act(s, { type: 'manual.moveCard', seat: 0, objectId: bolt, to: 'hand' }).state;
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: -2 }).state;
    expect(s.players[0]!.lifeLostThisTurn ?? 0).toBe(0);
    const inHand = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Bolt')!;
    s = decide(s, { kind: 'cast', objectId: inHand }).state;
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 0 }] }).state);
    expect(s.players[0]!.lifeLostThisTurn).toBe(3);
    s = passUntil(s, (x) => x.turn.active === 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    expect(s.players[0]!.lifeLostThisTurn).toBe(0);
  });
});

describe('life, starting life and a sum', () => {
  it('a static that reads "2 more than your starting life total"', () => {
    let s = place(place(game([PLAINS, SAINT, TEST_BEAR]), 0, 'Test Saint'), 0, 'Test Bear');
    const bear = onField(s, 'Test Bear')[0]!;
    expect(s.players[0]!.startingLife).toBe(s.players[0]!.life);
    expect(objectView(s, bear).power).toBe(2);
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: 2 }).state;
    expect(objectView(s, bear).power).toBe(3);
  });
});
