/**
 * ADR-041, the pieces the Hearthhull deck needed: Station (tap another
 * creature as a cost, the ability sees it as `chosen`), card types added by a
 * static, extra land plays (conditional, and "this turn"), stun counters,
 * playing lands from the top of the library, "put into a graveyard from
 * anywhere", and a dying creature's last known power.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import { fixtures, objectView, type Ability, type CardDefinition, type DecisionRequest, type GameState } from '@mtg-runner/engine';

const { deck, FOREST, TEST_BEAR } = fixtures;

function permanent(id: string, name: string, abilities: Ability[], extra: Partial<CardDefinition['faces'][number]> = {}): CardDefinition {
  const f = TEST_BEAR.faces[0]!;
  return { ...TEST_BEAR, oracleId: id, name, faces: [{ ...f, name, manaCost: '{1}', power: 1, toughness: 1, script: { abilities }, ...extra }] };
}
const charged = (n: number) => ({ kind: 'compare' as const, left: { countersOn: 'self' as const, counter: 'charge' }, op: '>=' as const, right: n });

/** a Spacecraft: Station; 2+ | an extra land each turn; 4+ | it's a flying creature */
const SHIP = permanent(
  'test-ship',
  'Test Ship',
  [
    { kind: 'activated', cost: { tapOther: { what: { types: ['Creature'], controller: 'you' }, count: 1 } }, timing: 'sorcery', effect: { op: 'addCounters', what: 'self', counter: 'charge', count: { powerOf: 'chosen' } } },
    { kind: 'extraLandDrop', count: 1, condition: charged(2) },
    { kind: 'static', applies: { isSelf: true }, addTypes: ['Creature'], keywords: ['flying'], condition: charged(4) },
  ],
  { types: ['Artifact'], subtypes: ['Spacecraft'], power: 3, toughness: 3 },
);
/** "Enters tapped with two stun counters." */
const SLEEPER = permanent('test-sleeper', 'Test Sleeper', [{ kind: 'entersTapped' }, { kind: 'entersWithCounters', counter: 'stun', count: 2 }], { power: 5, toughness: 5 });
/** "You may play lands from the top of your library." + "Whenever a land card is put into your graveyard from anywhere, draw a card." + "When this dies, you gain life equal to its power." */
const DIGGER = permanent('test-digger', 'Test Digger', [
  { kind: 'playLandsFromTop' },
  { kind: 'triggered', trigger: { on: 'putIntoGraveyard', which: { types: ['Land'], controller: 'you' } }, effect: { op: 'draw', player: 'controller', count: 1 } },
  { kind: 'triggered', trigger: { on: 'dies', which: 'self' }, effect: { op: 'gainLife', player: 'controller', amount: 'eventAmount' } },
]);

const DEFS = [...fixtures.ALL_FIXTURES, SHIP, SLEEPER, DIGGER];
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
function game(mine: CardDefinition[]): GameState {
  const d = deck(mine.map((c) => [c, Math.floor(40 / mine.length)] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(d, deck([[FOREST, 40]]), { defs: DEFS }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 50);

describe('Station', () => {
  it('taps another creature, even a summoning-sick one, and adds counters equal to its power', () => {
    let s = place(place(place(game([FOREST, SHIP, TEST_BEAR]), 0, 'Test Ship'), 0, 'Test Bear'), 0, 'Test Bear');
    const ship = onField(s, 'Test Ship')[0]!;
    const [bear, other] = onField(s, 'Test Bear') as [number, number];
    expect(objectView(s, ship).types).not.toContain('Creature');
    s = decide(s, { kind: 'activate', objectId: ship, abilityIndex: 0 }).state;
    const p = s.pending as Extract<DecisionRequest, { kind: 'chooseObjects' }>;
    expect(p.purpose).toBe('tap');
    expect(p.candidates).not.toContain(ship);
    s = settle(decide(s, { kind: 'chooseObjects', objectIds: [bear] }).state);
    expect(s.objects[bear]!.tapped).toBe(true);
    expect(s.objects[ship]!.counters.charge).toBe(2);
    s = settle(decide(s, { kind: 'activate', objectId: ship, abilityIndex: 0 }).state);
    expect(s.objects[other]!.tapped).toBe(true);
    const v = objectView(s, ship);
    expect(v.types).toContain('Creature');
    expect(v.keywords).toContain('flying');
    expect(v.power).toBe(3);
    // no untapped creature left: Station is not offered
    expect(priority(s).options.some((o) => o.kind === 'activate' && o.objectId === ship)).toBe(false);
  });

  it('a conditional extra land drop only counts at its threshold', () => {
    let s = place(place(game([FOREST, SHIP, TEST_BEAR]), 0, 'Test Ship'), 0, 'Test Bear');
    const ship = onField(s, 'Test Ship')[0]!;
    for (const id of s.zones[0]!.library.filter((x) => objectView(s, x).types.includes('Land')).slice(0, 2)) {
      s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' }).state;
    }
    const lands = () => priority(s).options.filter((o) => o.kind === 'playLand');
    s = decide(s, { kind: 'playLand', objectId: (lands()[0] as { objectId: number }).objectId }).state;
    expect(lands()).toHaveLength(0);
    // the only other creature is picked without asking: 2 charge counters from a 2-power Bear
    s = settle(decide(s, { kind: 'activate', objectId: ship, abilityIndex: 0 }).state);
    expect(s.objects[ship]!.counters.charge).toBe(2);
    expect(lands().length).toBeGreaterThan(0);
  });
});

describe('stun counters', () => {
  it('remove a counter instead of untapping', () => {
    let s = place(game([FOREST, SLEEPER]), 0, 'Test Sleeper');
    const sleeper = onField(s, 'Test Sleeper')[0]!;
    expect(s.objects[sleeper]!.tapped).toBe(true);
    expect(s.objects[sleeper]!.counters.stun).toBe(2);
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    expect(s.objects[sleeper]!.tapped).toBe(true);
    expect(s.objects[sleeper]!.counters.stun).toBe(1);
    // the table's own untap gesture still untaps
    s = act(s, { type: 'manual.tap', seat: 0, objectId: sleeper, tapped: false }).state;
    expect(s.objects[sleeper]!.tapped).toBe(false);
  });
});

describe('lands from the top, lands to the graveyard, last known power', () => {
  it('offers a land on top of the library, draws when a land hits the graveyard, and gains its power on dying', () => {
    let s = place(game([FOREST, DIGGER]), 0, 'Test Digger');
    const land = s.zones[0]!.library.find((id) => objectView(s, id).types.includes('Land'))!;
    s = act(fixtures.showTo(s, 0, land), { type: 'manual.moveCard', seat: 0, objectId: land, to: 'library', position: 'top' }).state;
    const top = s.zones[0]!.library[0]!;
    expect(s.players[0]!.landsPlayedThisTurn).toBe(0);
    expect(priority(s).options.some((o) => o.kind === 'playLand' && o.objectId === top)).toBe(true);

    const hand = s.zones[0]!.hand.length;
    s = settle(act(s, { type: 'manual.mill', seat: 0, player: 0, count: 1 }).state);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);

    const digger = onField(s, 'Test Digger')[0]!;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: digger, counter: '+1/+1', count: 3 }).state;
    const life = s.players[0]!.life;
    s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: digger, to: 'graveyard' }).state);
    expect(s.players[0]!.life).toBe(life + 4);
  });
});
