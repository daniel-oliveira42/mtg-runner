/**
 * Floating mana pool (ADR-049): cardboard credit that complements
 * `manaSources`/`planPayment`. Empty pool → the planner is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { act, atStep, decide, mono, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  affordableX,
  apply,
  findInHand,
  fixtures,
  objectView,
  parseManaCost,
  planPayment,
  project,
  type DecisionRequest,
  type GameState,
  withX,
} from '@mtg-runner/engine';

const { deck, FOREST, MOUNTAIN, TEST_BOLT, TEST_BEAR, TEST_FILTER_LAND, TEST_NEXUS, TEST_OBELISK, TEST_TREASURE_MAKER, TEST_TINKERER } = fixtures;

function toHand(state: GameState, seat: 0 | 1, name: string): GameState {
  const z = state.zones[seat]!;
  const found = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name);
  if (found === undefined) throw new Error(`${name} not found`);
  if (z.hand.includes(found)) return state;
  return act(fixtures.showTo(state, seat, found), { type: 'manual.moveCard', seat, objectId: found, to: 'hand' }).state;
}

describe('planPayment with an empty pool is unchanged (ADR-049)', () => {
  it('still taps Forests for {G} and leaves surplus lands untapped', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[MOUNTAIN, 40]])));
    let s = passUntil(place(place(r.state, 0, 'Forest'), 0, 'Forest'), atStep(0, 'main1'));
    const forests = s.battlefield.filter((id) => s.objects[id]!.controller === 0);
    const pay = planPayment(s, 0, parseManaCost('{G}'));
    expect(pay).toHaveLength(1);
    expect(forests).toContain(pay![0]);
    expect(s.players[0]!.mana).toBeUndefined();
  });
});

describe('manual.addMana', () => {
  it('unlocks a spell the battlefield alone cannot pay, and still taps lands for the rest', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 20]]), deck([[MOUNTAIN, 40]])));
    let s = passUntil(place(r.state, 0, 'Forest'), atStep(0, 'main1'));
    s = toHand(s, 0, 'Test Bear');
    const bear = findInHand(s, 0, 'Test Bear')!;
    const pending = s.pending as { kind: 'priority'; options: { kind: string; objectId?: number }[] };
    expect(pending.options.some((o) => o.kind === 'cast' && o.objectId === bear)).toBe(false);

    const paid = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'C', delta: 1 });
    expect(paid.steps.some((st) => st.event.type === 'manaChanged')).toBe(true);
    s = paid.state;
    expect(s.players[0]!.mana).toEqual({ C: 1 });
    expect(project(s, 0).players[0]!.mana).toEqual({ C: 1 });

    const after = s.pending as { kind: 'priority'; options: { kind: string; objectId?: number }[] };
    expect(after.options.some((o) => o.kind === 'cast' && o.objectId === bear)).toBe(true);

    const forest = s.battlefield.find((id) => s.objects[id]!.controller === 0)!;
    const plan = planPayment(s, 0, parseManaCost('{1}{G}'))!;
    expect(plan).toEqual([forest]);

    s = decide(s, { kind: 'cast', objectId: bear }).state;
    expect(s.objects[forest]!.tapped).toBe(true);
    expect(s.players[0]!.mana).toBeUndefined();
    expect(s.stack[0]!.name).toBe('Test Bear');
  });

  it('pays a whole cost from the pool without tapping a land that could have paid it', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_BOLT, 20]]), deck([[FOREST, 40]])));
    let s = passUntil(place(r.state, 0, 'Mountain'), atStep(0, 'main1'));
    s = toHand(s, 0, 'Test Bolt');
    s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'R', delta: 1 }).state;
    const mountain = s.battlefield[0]!;
    expect(planPayment(s, 0, parseManaCost('{R}'))).toEqual([]);
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bolt')!, pay: { prefer: [] } }).state;
    // bolt needs a target
    if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.objects[mountain]!.tapped).toBe(false);
    expect(s.players[0]!.mana).toBeUndefined();
  });

  it('refuses a bot and a debit below zero', () => {
    const r = start({
      ...twoPlayerConfig(mono(MOUNTAIN), mono(FOREST)),
      players: [
        { name: 'A', deck: fixtures.deck([[MOUNTAIN, 40]]), manualAllowed: false },
        { name: 'B', deck: fixtures.deck([[FOREST, 40]]) },
      ],
    });
    expect(apply(r.state, { type: 'manual.addMana', seat: 0, player: 0, pip: 'R', delta: 1 }).error).toMatch(/not allowed/);

    const human = start(twoPlayerConfig(mono(MOUNTAIN), mono(FOREST)));
    expect(apply(human.state, { type: 'manual.addMana', seat: 0, player: 0, pip: 'R', delta: -1 }).error).toMatch(/no mana/);
  });

  it('empties unused mana at the end of the step', () => {
    const r = start(twoPlayerConfig(mono(MOUNTAIN), mono(FOREST)));
    let s = passUntil(r.state, atStep(0, 'main1'));
    s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'R', delta: 1 }).state;
    expect(s.players[0]!.mana).toEqual({ R: 1 });
    s = passUntil(s, (x) => x.turn.step !== 'main1' && x.pending?.kind === 'priority');
    expect(s.players[0]!.mana).toBeUndefined();
  });

  it('counts toward affordable X', () => {
    const r = start(twoPlayerConfig(mono(MOUNTAIN), mono(FOREST)));
    let s = passUntil(r.state, atStep(0, 'main1'));
    const base = parseManaCost('{X}');
    expect(affordableX(s, 0, base)).toEqual([0]);
    s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'C', delta: 1 }).state;
    s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'C', delta: 1 }).state;
    expect(affordableX(s, 0, base)).toEqual([0, 1, 2]);
    expect(planPayment(s, 0, withX(base, 2))).toEqual([]);
  });
});

describe('manual.produceMana', () => {
  it.each(['C', 'R', 'W'] as const)('a source with a painful alternative only deals damage for its colored pips: %s', pip => {
    const r = start(twoPlayerConfig(mono(fixtures.TEST_PAINLAND), mono(FOREST)));
    let s = passUntil(place(r.state, 0, fixtures.TEST_PAINLAND.name), atStep(0, 'main1'));
    const source = s.battlefield[0]!;
    const life = s.players[0]!.life;
    s = act(s, { type: 'manual.produceMana', seat: 0, objectId: source, pips: [pip] }).state;
    expect(s.players[0]!.mana).toEqual({ [pip]: 1 });
    expect(s.players[0]!.life).toBe(life - (pip === 'C' ? 0 : 1));
    expect(s.objects[source]!.tapped).toBe(true);
  });
  it('taps a Mountain into {R} and the next cast spends the pool, not another land', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_BOLT, 20]]), deck([[FOREST, 40]])));
    let s = passUntil(place(place(r.state, 0, 'Mountain'), 0, 'Mountain'), atStep(0, 'main1'));
    s = toHand(s, 0, 'Test Bolt');
    const [first, second] = s.battlefield.filter((id) => s.objects[id]!.controller === 0);
    s = act(s, { type: 'manual.produceMana', seat: 0, objectId: first!, pips: ['R'] }).state;
    expect(s.objects[first!]!.tapped).toBe(true);
    expect(s.objects[second!]!.tapped).toBe(false);
    expect(s.players[0]!.mana).toEqual({ R: 1 });
    expect(planPayment(s, 0, parseManaCost('{R}'))).toEqual([]);

    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bolt')! }).state;
    if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.objects[second!]!.tapped).toBe(false);
    expect(s.players[0]!.mana).toBeUndefined();
  });

  it('an any-color source requires a legal pip; a source with debt refuses', () => {
    const r = start(twoPlayerConfig(deck([[TEST_NEXUS, 10], [TEST_FILTER_LAND, 10], [MOUNTAIN, 20]]), deck([[FOREST, 40]])));
    let s = passUntil(place(place(r.state, 0, 'Test Nexus'), 0, 'Test Mossy Vale'), atStep(0, 'main1'));
    const nexus = s.battlefield.find((id) => s.defs[s.cards[s.objects[id]!.cardId]!.oracleId]!.faces[0]!.name === 'Test Nexus')!;
    const filter = s.battlefield.find((id) => id !== nexus)!;

    expect(apply(s, { type: 'manual.produceMana', seat: 0, objectId: nexus, pips: ['C'] }).error).toMatch(/illegal mana type/);
    s = act(s, { type: 'manual.produceMana', seat: 0, objectId: nexus, pips: ['U'] }).state;
    expect(s.players[0]!.mana).toEqual({ U: 1 });

    expect(apply(s, { type: 'manual.produceMana', seat: 0, objectId: filter, pips: ['R', 'G'] }).error).toMatch(/mana cost/);
  });

  it('Sol Ring shape produces two pips from one tap', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 4], [MOUNTAIN, 36]]), deck([[FOREST, 40]])));
    let s = passUntil(place(r.state, 0, 'Test Obelisk'), atStep(0, 'main1'));
    const rock = s.battlefield[0]!;
    s = act(s, { type: 'manual.produceMana', seat: 0, objectId: rock, pips: ['C', 'C'] }).state;
    expect(s.objects[rock]!.tapped).toBe(true);
    expect(s.players[0]!.mana).toEqual({ C: 2 });
  });
});

describe('a payment decision (ADR-015) that also needs the pool (mesa bug regression)', () => {
  it('confirming the suggested plan spends the pool alongside an unreserved Treasure, without erroring', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TREASURE_MAKER, 1], [TEST_TINKERER, 1], [MOUNTAIN, 38]]), deck([[FOREST, 40]])));
    let s = passUntil(place(r.state, 0, 'Mountain'), atStep(0, 'main1'));
    s = toHand(s, 0, 'Test Gilded Find');
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Gilded Find')! }).state;
    s = passUntil(s, (x) => x.stack.length === 0); // resolves: two Treasures enter, the Mountain stays tapped
    expect(s.battlefield.filter((id) => objectView(s, id).name === 'Treasure')).toHaveLength(2);

    s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'C', delta: 1 }).state;
    expect(s.players[0]!.mana).toEqual({ C: 1 });

    s = toHand(s, 0, 'Test Tinkerer');
    const tinkerer = findInHand(s, 0, 'Test Tinkerer')!;
    // the pool covers one of the two generic mana, so the plan is a single Treasure — not two
    const plan = planPayment(s, 0, parseManaCost('{2}'))!;
    expect(plan).toHaveLength(1);

    s = decide(s, { kind: 'cast', objectId: tinkerer, pay: { confirmCreatures: true } }).state;
    expect(s.pending?.kind).toBe('payment'); // the Treasure is unreserved and sacrifice: true (ADR-015)
    const pending = s.pending as Extract<DecisionRequest, { kind: 'payment' }>;
    expect(pending.suggested).toEqual(plan);

    // this is exactly what the desktop UI sends when the player accepts the highlighted plan as-is
    // (apps/desktop/src/ui/usePrompt.tsx's paymentPrompt) — it must not throw "cannot pay mana cost"
    s = decide(s, { kind: 'payment', sources: pending.suggested }).state;
    expect(s.stack[0]?.name).toBe('Test Tinkerer');
    expect(s.players[0]!.mana).toBeUndefined();
    expect(s.battlefield.filter((id) => objectView(s, id).name === 'Treasure')).toHaveLength(1);
  });
});
