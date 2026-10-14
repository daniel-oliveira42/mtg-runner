/**
 * ADR-039, the pieces the Aragorn deck needed: counter a spell, look at the
 * top N and take one, tokens that enter attacking, "activate only if", the
 * most any opponent controls, the monarch conditions, and the new selectors.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig, toAttackers } from './helpers';
import { fixtures, objectView, type Ability, type CardDefinition, type DecisionRequest, type GameState } from '@mtg-runner/engine';

const { deck, MOUNTAIN, FOREST, TEST_BEAR, TEST_BOLT } = fixtures;

function creature(id: string, name: string, abilities: Ability[], extra: Partial<CardDefinition['faces'][number]> = {}): CardDefinition {
  const f = TEST_BEAR.faces[0]!;
  return { ...TEST_BEAR, oracleId: id, name, faces: [{ ...f, name, manaCost: '{1}', power: 1, toughness: 1, script: { abilities }, ...extra }] };
}
function instant(id: string, name: string, ability: Ability): CardDefinition {
  const f = TEST_BOLT.faces[0]!;
  return { ...TEST_BOLT, oracleId: id, name, faces: [{ ...f, name, manaCost: '{R}', script: { abilities: [ability] } }] };
}

const NEGATE = instant('test-negate', 'Test Negate', { kind: 'spell', targets: [{ kind: 'object', selector: { zone: 'stack', excludeSelf: true } }], effect: { op: 'counterSpell', what: { target: 0 } } });
/** "When this enters, look at the top four cards; you may put a land card from among them into your hand; the rest on the bottom." */
const SCOUT = creature('test-scout', 'Test Scout', [{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'dig', count: 4, filter: { anyOf: [{ types: ['Land'] }, { subtypes: ['Bear'] }] }, max: 1, to: 'hand', rest: 'bottom' } }]);
/** "Whenever you attack, for each opponent create a 1/1 tapped and attacking." */
const MARSHAL = creature('test-marshal', 'Test Marshal', [
  { kind: 'triggered', trigger: { on: 'attacks', which: { oneOrMore: { types: ['Creature'], controller: 'you' } } }, effect: { op: 'createToken', player: 'controller', count: 1, attacking: 'eachOpponent', token: { name: 'Recruit', colors: ['W'], types: ['Creature'], subtypes: ['Human'], keywords: [], power: 1, toughness: 1 } } },
]);
/** "{T}: Draw a card. Activate only if an opponent controls more lands than you." */
const SURVEYOR = creature('test-surveyor', 'Test Surveyor', [
  { kind: 'activated', cost: { tap: true }, requires: { kind: 'compare', left: { mostAmongOpponents: { types: ['Land'] } }, op: '>', right: { count: { types: ['Land'], controller: 'you' } } }, effect: { op: 'draw', player: 'controller', count: 1 } },
]);
/** "Nonlegendary creatures you control that entered this turn get +1/+1." */
const HERALD = creature('test-herald-2', 'Test Crier', [{ kind: 'static', applies: { types: ['Creature'], controller: 'you', notSupertypes: ['Legendary'], enteredThisTurn: true, minManaValue: 1 }, power: 1, toughness: 1 }], { supertypes: ['Legendary'] });

const DEFS = [...fixtures.ALL_FIXTURES, NEGATE, SCOUT, MARSHAL, SURVEYOR, HERALD];
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
const toHand = (s: GameState, seat: number, name: string) => {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(s, o).name === name)!;
  return z.hand.includes(id) ? s : act(fixtures.showTo(s, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
};

function game(mine: CardDefinition[], theirs: CardDefinition[] = [FOREST]): GameState {
  const d = (cards: CardDefinition[]) => deck(cards.map((c) => [c, Math.floor(40 / cards.length)] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(d(mine), d(theirs), { defs: DEFS }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const castByName = (s: GameState, name: string) => {
  const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
  const opt = p.options.find((o) => o.kind === 'cast' && o.name === name) as { objectId: number };
  return decide(s, { kind: 'cast', objectId: opt.objectId }).state;
};

describe('counterSpell', () => {
  it('counters a spell on the stack, which never resolves', () => {
    let s = game([MOUNTAIN, TEST_BOLT, NEGATE]);
    s = place(place(s, 0, 'Mountain'), 0, 'Mountain');
    s = toHand(toHand(s, 0, 'Test Bolt'), 0, 'Test Negate');
    const life = s.players[1]!.life;
    s = decide(castByName(s, 'Test Bolt'), { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    const bolt = s.stack[0]!.objectId!;
    s = castByName(s, 'Test Negate');
    const legal = (s.pending as Extract<DecisionRequest, { kind: 'targets' }>).legal[0]!;
    expect(legal).toEqual([{ kind: 'object', objectId: bolt }]);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: bolt }] }).state;
    s = passUntil(s, (x) => x.stack.length === 0 && x.pending?.kind === 'priority', 20);
    expect(s.players[1]!.life).toBe(life);
    expect(s.zones[0]!.graveyard.map((id) => objectView(s, id).name)).toEqual(expect.arrayContaining(['Test Bolt', 'Test Negate']));
  });
});

describe('dig', () => {
  it('shows only the top cards, takes a matching one, and puts the rest on the bottom without shuffling', () => {
    let s = toHand(game([MOUNTAIN, SCOUT, TEST_BOLT]), 0, 'Test Scout');
    const top4 = s.zones[0]!.library.slice(0, 4);
    const below = s.zones[0]!.library.slice(4, 10);
    const before = s;
    s = place(s, 0, 'Test Scout');
    s = passUntil(s, (x) => x.pending?.kind === 'librarySearch', 10);
    const p = s.pending as Extract<DecisionRequest, { kind: 'librarySearch' }>;
    expect(p.cards).toEqual(s.zones[0]!.library.slice(0, 4));
    expect(p.fromTop).toBe(true);
    const pick = p.candidates[0];
    s = decide(s, { kind: 'librarySearch', picks: pick !== undefined ? [{ objectId: pick, to: 'hand' }] : [], shuffle: true }).state;
    s = passUntil(s, (x) => x.stack.length === 0 && x.pending?.kind === 'priority', 20);
    const lib = s.zones[0]!.library;
    expect(lib.slice(0, below.length)).toEqual(below);
    // moving to the bottom makes new objects: compare the cards
    const cardOf = (x: GameState, id: number) => x.objects[id]!.cardId;
    const restCards = top4.filter((id) => id !== pick).map((id) => before.objects[id]!.cardId);
    expect(lib.slice(-restCards.length).map((id) => cardOf(s, id))).toEqual(restCards);
  });
});

describe('tokens that enter attacking', () => {
  it('one per opponent, tapped and attacking, and they deal damage', () => {
    let s = game([MOUNTAIN, MARSHAL]);
    s = place(s, 0, 'Test Marshal');
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    const life = s.players[1]!.life;
    s = toAttackers(s, 0);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Test Marshal')[0]!, defender: 1 }] }).state;
    s = passUntil(s, (x) => onField(x, 'Recruit').length === 1 && x.stack.length === 0 && x.triggerBatches.length === 0, 20);
    const recruit = s.objects[onField(s, 'Recruit')[0]!]!;
    expect(recruit.tapped).toBe(true);
    expect(recruit.attacking).toBe(1);
    s = passUntil(s, (x) => x.turn.step === 'main2', 50);
    expect(s.players[1]!.life).toBe(life - 2);
  });
});

describe('activate only if, and the most among opponents', () => {
  it('is offered only while an opponent has more lands', () => {
    let s = game([MOUNTAIN, SURVEYOR], [FOREST]);
    s = place(s, 0, 'Test Surveyor');
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority' && x.stack.length === 0);
    const offered = (x: GameState) => (x.pending as Extract<DecisionRequest, { kind: 'priority' }>).options.some((o) => o.kind === 'activate');
    const mine = s.battlefield.filter((id) => s.objects[id]!.controller === 0 && objectView(s, id).types.includes('Land')).length;
    const theirs = s.battlefield.filter((id) => s.objects[id]!.controller === 1 && objectView(s, id).types.includes('Land')).length;
    expect(offered(s)).toBe(theirs > mine);
    s = place(place(s, 1, 'Forest'), 1, 'Forest');
    const theirs2 = theirs + 2;
    expect(offered(s)).toBe(theirs2 > mine);
  });
});

describe('monarch conditions and selectors', () => {
  it('noMonarch and isMonarch for the trigger player', async () => {
    const { evalCondition } = await import('../src/conditions');
    const envFor = (controller: number, self: null) => ({ controller, self, targets: [], x: 0 });
    let s = game([MOUNTAIN]);
    expect(evalCondition(s, { kind: 'noMonarch' }, envFor(0, null))).toBe(true);
    s = act(s, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player: 1 }).state;
    expect(evalCondition(s, { kind: 'noMonarch' }, envFor(0, null))).toBe(false);
    expect(evalCondition(s, { kind: 'isMonarch' }, envFor(0, null))).toBe(false);
    expect(evalCondition(s, { kind: 'isMonarch', who: 'subjectPlayer' }, { ...envFor(0, null), subjectPlayer: 1 })).toBe(true);
  });

  it('notSupertypes, enteredThisTurn and minManaValue', () => {
    let s = place(place(game([MOUNTAIN, HERALD, TEST_BEAR]), 0, 'Test Crier'), 0, 'Test Bear');
    const bear = onField(s, 'Test Bear')[0]!;
    const crier = onField(s, 'Test Crier')[0]!;
    // the Bear (nonlegendary, entered now, mana value 2) gets it; the legendary Crier does not
    expect(objectView(s, bear).power).toBe(3);
    expect(objectView(s, crier).power).toBe(1);
    s = passUntil(s, (x) => x.turn.number > 1 && x.pending?.kind === 'priority');
    expect(objectView(s, bear).power).toBe(2);
  });
});
