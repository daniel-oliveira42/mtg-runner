/**
 * Planeswalkers (ADR-033) and double-faced cards (ADR-032): loyalty on
 * entering, loyalty abilities once per turn at sorcery speed, damage and
 * attacks that remove loyalty, 0 loyalty dies; Grist's shape transforming from
 * the graveyard into a planeswalker; Sephiroth's shape transforming on the
 * fourth resolution and its emblem triggering from the command zone.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import { fixtures, legalTargets, objectView, project, type DecisionRequest, type GameState, type Seat } from '@mtg-runner/engine';

const {
  deck,
  FOREST,
  MOUNTAIN,
  SWAMP,
  TEST_ANTHEM,
  TEST_BEAR,
  TEST_BOLT,
  TEST_GRAVE_CALL,
  TEST_LARVA_DFC,
  TEST_RAIDER,
  TEST_SOLDIER_DFC,
  TEST_TIDE_WALKER,
  TEST_WALKER,
} = fixtures;

const nameOf = (s: GameState, id: number) => objectView(s, id).name;
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => nameOf(s, id) === name);
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;

function main(state: GameState, seat: Seat = 0, later = false): GameState {
  const from = state.turn.number;
  return passUntil(state, (x) => x.turn.active === seat && (!later || x.turn.number > from) && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
function resolve(s: GameState): GameState {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
}
function find(s: GameState, seat: Seat, name: string): number {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library, ...z.graveyard].find((o) => nameOf(s, o) === name);
  if (id === undefined) throw new Error(`${name} not found`);
  return id;
}
const loyaltyOptions = (s: GameState, id: number) =>
  priority(s).options.flatMap((o) => (o.kind === 'activate' && o.objectId === id && o.loyalty !== undefined ? [o.loyalty] : []));

function withWalker(): GameState {
  const r = start(twoPlayerConfig(deck([[TEST_WALKER, 1], [TEST_ANTHEM, 1], [SWAMP, 38]]), deck([[TEST_RAIDER, 10], [TEST_BOLT, 10], [MOUNTAIN, 20]])));
  // the Anthem is there so the −2 ("destroy target artifact or enchantment") has a target
  return place(place(main(r.state), 0, 'Test Anthem'), 0, 'Test Swarm Queen');
}

describe('loyalty', () => {
  it('enters with its printed loyalty and offers only the abilities it can pay', () => {
    const s = withWalker();
    const pw = onField(s, 'Test Swarm Queen')[0]!;
    expect(s.objects[pw]!.counters.loyalty).toBe(3);
    expect(loyaltyOptions(s, pw).sort()).toEqual([-2, 1].sort()); // −6 needs 6 loyalty
  });

  it('one loyalty ability per turn: +1 makes an Insect, then nothing more this turn', () => {
    let s = withWalker();
    const pw = onField(s, 'Test Swarm Queen')[0]!;
    const plus = priority(s).options.find((o) => o.kind === 'activate' && o.objectId === pw && o.loyalty === 1)!;
    s = decide(s, { kind: 'activate', objectId: pw, abilityIndex: (plus as { abilityIndex: number }).abilityIndex }).state;
    expect(s.objects[pw]!.counters.loyalty).toBe(4);
    s = resolve(s);
    expect(onField(s, 'Insect')).toHaveLength(1);
    expect(loyaltyOptions(s, pw)).toEqual([]);
    s = main(s, 0, true);
    expect(loyaltyOptions(s, pw)).toContain(1);
  });

  it('damage removes loyalty, and a planeswalker with none dies', () => {
    let s = withWalker();
    const pw = onField(s, 'Test Swarm Queen')[0]!;
    expect(legalTargets(s, { kind: 'any' }, 1, null).some((t) => t.kind === 'object' && t.objectId === pw)).toBe(true);
    s = passUntil(s, (x) => x.turn.active === 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    for (let i = 0; i < 2; i++) s = place(s, 1, 'Mountain');
    const bolt = find(s, 1, 'Test Bolt');
    s = act(s, { type: 'manual.moveCard', seat: 1, objectId: bolt, to: 'hand' }).state;
    const inHand = s.zones[1]!.hand.find((id) => nameOf(s, id) === 'Test Bolt')!;
    s = decide(s, { kind: 'cast', objectId: inHand }).state;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: pw }] }).state;
    s = resolve(s);
    expect(onField(s, 'Test Swarm Queen')).toHaveLength(0);
    expect(s.zones[0]!.graveyard.some((id) => nameOf(s, id) === 'Test Swarm Queen')).toBe(true);
  });
});

describe('attacking a planeswalker', () => {
  it('is offered, and unblocked combat damage goes to its loyalty instead of the player', () => {
    let s = withWalker();
    const pw = onField(s, 'Test Swarm Queen')[0]!;
    s = passUntil(s, (x) => x.turn.active === 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    s = place(s, 1, 'Test Raider'); // haste
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    const p = s.pending as Extract<DecisionRequest, { kind: 'attackers' }>;
    expect(p.planeswalkers).toEqual([{ objectId: pw, name: 'Test Swarm Queen', controller: 0 }]);
    const raider = onField(s, 'Test Raider')[0]!;
    const life = s.players[0]!.life;
    expect(() => decide(s, { kind: 'attackers', attackers: [{ objectId: raider, defender: 1, planeswalker: pw }] })).toThrow();
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: raider, defender: 0, planeswalker: pw }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'main2');
    expect(s.players[0]!.life).toBe(life);
    expect(s.objects[pw]!.counters.loyalty).toBe(1);
  });
});

describe("Grist's shape: transforming from the graveyard", () => {
  it('pays {G}, exiles itself and returns as a planeswalker with its loyalty', () => {
    const r = start(twoPlayerConfig(deck([[TEST_LARVA_DFC, 1], [TEST_GRAVE_CALL, 1], [TEST_BEAR, 1], [SWAMP, 18], [FOREST, 19]]), deck([[MOUNTAIN, 40]])));
    let s = main(r.state);
    s = act(fixtures.showTo(s, 0, find(s, 0, 'Test Grave Call')), { type: 'manual.moveCard', seat: 0, objectId: find(s, 0, 'Test Grave Call'), to: 'hand' }).state;
    s = act(fixtures.showTo(s, 0, find(s, 0, 'Test Bear')), { type: 'manual.moveCard', seat: 0, objectId: find(s, 0, 'Test Bear'), to: 'graveyard' }).state;
    for (const n of ['Swamp', 'Swamp', 'Forest', 'Test Hungry Larva']) s = place(s, 0, n);
    const larva = onField(s, 'Test Hungry Larva')[0]!;
    expect(s.objects[larva]!.faceIndex).toBe(0);

    const call = s.zones[0]!.hand.find((id) => nameOf(s, id) === 'Test Grave Call')!;
    s = decide(s, { kind: 'cast', objectId: call }).state;
    const bear = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Test Bear')!;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: bear }] }).state;
    s = resolve(resolve(s));
    expect(s.pending?.kind).toBe('optional');
    const r2 = decide(s, { kind: 'optional', accept: true });
    s = r2.state;
    const swarm = onField(s, 'Test Plague Swarm')[0]!;
    expect(swarm).toBeDefined();
    expect(s.objects[swarm]!.faceIndex).toBe(1);
    expect(s.objects[swarm]!.counters.loyalty).toBe(3);
    expect(objectView(s, swarm).types).toEqual(['Planeswalker']);
    expect(onField(s, 'Test Hungry Larva')).toHaveLength(0);
    expect(project(s, 1).battlefield.find((o) => o.objectId === swarm)!.faceIndex).toBe(1);
  });
});

describe("Sephiroth's shape: the fourth resolution transforms it", () => {
  it('transforms in place on the fourth death this turn and the emblem then triggers too', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SOLDIER_DFC, 1], [TEST_BEAR, 6], [SWAMP, 33]]), deck([[MOUNTAIN, 40]])));
    let s = main(r.state);
    s = place(s, 0, 'Test Fabled Soldier');
    const soldier = onField(s, 'Test Fabled Soldier')[0]!;
    for (let i = 0; i < 5; i++) s = place(s, 0, 'Test Bear');
    const bears = onField(s, 'Test Bear');
    const opp = s.players[1]!.life;

    const kill = (x: GameState, id: number) => resolve(act(x, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' }).state);
    // manual moves to the graveyard are not "dies" (not from destruction)... they are: battlefield → graveyard
    for (let i = 0; i < 3; i++) s = kill(s, bears[i]!);
    expect(s.objects[soldier]!.faceIndex).toBe(0);
    expect(s.players[1]!.life).toBe(opp - 3);
    const r4 = act(s, { type: 'manual.moveCard', seat: 0, objectId: bears[3]!, to: 'graveyard' });
    s = resolve(r4.state);
    expect(s.objects[soldier]!.faceIndex).toBe(1);
    expect(nameOf(s, soldier)).toBe('Test Winged Angel');
    expect(objectView(s, soldier).keywords).toContain('flying');
    expect(s.emblems.map((e) => e.name)).toEqual(['Test Nova']);
    expect(s.players[1]!.life).toBe(opp - 4);

    // the transformed face has no death trigger, the emblem does
    s = kill(s, bears[4]!);
    expect(s.players[1]!.life).toBe(opp - 5);
  });
});

describe('a planeswalker that is a creature off the battlefield', () => {
  it('can be returned by "target creature card from your graveyard"', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TIDE_WALKER, 1], [SWAMP, 39]]), deck([[MOUNTAIN, 40]])));
    let s = main(r.state);
    s = act(fixtures.showTo(s, 0, find(s, 0, 'Test Hunger Tide')), { type: 'manual.moveCard', seat: 0, objectId: find(s, 0, 'Test Hunger Tide'), to: 'graveyard' }).state;
    const inYard = s.zones[0]!.graveyard[0]!;
    expect(objectView(s, inYard).types).toContain('Creature');
    expect(legalTargets(s, { kind: 'object', selector: { zone: 'graveyard', types: ['Creature'] } }, 0, null)).toEqual([{ kind: 'object', objectId: inYard }]);
    // back on the battlefield it is only a planeswalker, with its loyalty
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: inYard, to: 'battlefield' }).state;
    const pw = onField(s, 'Test Hunger Tide')[0]!;
    expect(objectView(s, pw).types).toEqual(['Planeswalker']);
    expect(s.objects[pw]!.counters.loyalty).toBe(3);
  });
});
