/**
 * Activated abilities (activate.ts, options.ts's manaSources/activateOptionFor)
 * against the fixture permanents built for this in fixtures.ts: a mana dork
 * (TEST_DORK), a targeted tap ability (TEST_PINGER), a sacrifice-cost ability
 * with no target (TEST_RECLAIMER), and a tap+mana ability on a non-creature
 * (TEST_TINKERER).
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  autoPay,
  fixtures,
  objectView,
  parseManaCost,
  validateScriptForM0,
  type Choice,
  type DecisionRequest,
  type GameState,
  type Seat,
} from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from './helpers';

const { deck, FOREST, MOUNTAIN, TEST_BEAR, TEST_DORK, TEST_PINGER, TEST_RECLAIMER, TEST_TINKERER, TEST_GROWTH } = fixtures;

/** Manually places named cards straight onto a seat's battlefield (from hand or library). */
function board(state: GameState, seat: Seat, names: string[]): GameState {
  let s = state;
  for (const name of names) {
    const z = s.zones[seat]!;
    const id = [...z.hand, ...z.library].find((o) => objectView(s, o).name === name);
    if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
    s = act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
  }
  return s;
}

/** Puts a card straight into hand (from wherever it is), so priorityOptions can find it as castable. */
function toHand(state: GameState, seat: Seat, name: string): GameState {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return act(state, { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
}

/** Advances to the seat's own next main1 with priority — the untap step in between clears summoning sickness. */
function nextOwnMain(state: GameState, seat: Seat): GameState {
  const from = state.turn.number;
  return passUntil(state, (x) => x.turn.active === seat && x.turn.number > from && x.pending?.kind === 'priority' && x.turn.step === 'main1');
}

const priorityOf = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
const activateOptions = (s: GameState) => priorityOf(s).options.filter((o) => o.kind === 'activate');

describe('validateScriptForM0 — mana ability boundary', () => {
  it('accepts the one-mana, tap-only shape', () => {
    expect(validateScriptForM0({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: ['G'] }] })).toEqual([]);
  });
  it('rejects a mana ability costing more than {T}', () => {
    expect(validateScriptForM0({ abilities: [{ kind: 'mana', cost: { tap: true, mana: '{1}' }, produces: ['G'] }] })).not.toEqual([]);
  });
  it('rejects a mana ability producing more than one mana per activation (Sol Ring-style rocks are M1+)', () => {
    expect(validateScriptForM0({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: ['G', 'G'] }] })).not.toEqual([]);
  });
  it('no longer rejects generic activated abilities', () => {
    expect(validateScriptForM0({ abilities: [{ kind: 'activated', cost: { tap: true }, effect: { op: 'draw', player: 'controller', count: 1 } }] })).toEqual([]);
  });
});

describe('mana sources', () => {
  it('a summoning-sick mana dork is not an available source', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 40]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Test Dork']);
    expect(autoPay(s, 0, parseManaCost('{G}'))).toBeNull();
  });

  it('once summoning sickness clears, the dork pays for a green spell — no Forest needed', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [TEST_GROWTH, 1], [TEST_BEAR, 38]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork']);
    const dork = s.battlefield.find((id) => objectView(s, id).name === 'Test Dork')!;
    s = toHand(s, 0, 'Test Growth');
    s = board(s, 0, ['Test Bear']); // a legal target for Test Growth
    s = nextOwnMain(s, 0);

    const pay = autoPay(s, 0, parseManaCost('{G}'));
    expect(pay).toEqual([dork]);

    const cast = priorityOf(s).options.find((o) => o.kind === 'cast' && o.name === 'Test Growth');
    expect(cast).toBeDefined();
    s = decide(s, { kind: 'cast', objectId: (cast as Extract<typeof cast, { kind: 'cast' }>)!.objectId }).state;
    // a target is required (any creature) — Test Bear is the only one
    const bear = s.battlefield.find((id) => objectView(s, id).name === 'Test Bear')!;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: bear }] }).state;
    expect(s.objects[dork]!.tapped).toBe(true); // the dork paid, not a land — there is no Forest on this board
  });

  it('a mana ability never shows up as a priority option — it does not use the stack (CR 605.3a)', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 40]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork']);
    s = nextOwnMain(s, 0);
    expect(activateOptions(s)).toEqual([]);
  });

  it('an artifact mana producer would bypass summoning sickness (documented via the creature check alone)', () => {
    // TEST_DORK is a creature and does respect it — this just pins the mechanism
    // the fixtures don't currently include a mana-producing artifact.
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 40]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Test Dork']);
    expect(s.objects[s.battlefield[0]!]!.summoningSick).toBe(true);
  });
});

describe('a targeted tap ability (Test Pinger)', () => {
  it('is unavailable while summoning sick', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PINGER, 40]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Test Pinger']);
    expect(activateOptions(s)).toEqual([]);
  });

  it('activates, asks for a target, resolves as damage, and taps its source', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PINGER, 40]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Pinger']);
    s = nextOwnMain(s, 0);
    const pinger = s.battlefield.find((id) => objectView(s, id).name === 'Test Pinger')!;

    const opt = activateOptions(s)[0]!;
    expect(opt).toMatchObject({ kind: 'activate', objectId: pinger, abilityIndex: 0, needsTargets: true });
    s = decide(s, { kind: 'activate', objectId: pinger, abilityIndex: 0 }).state;

    expect(s.pending!.kind).toBe('targets');
    const t = s.pending as Extract<DecisionRequest, { kind: 'targets' }>;
    expect(t.context).toMatchObject({ kind: 'activate', objectId: pinger, abilityIndex: 0 });
    expect(t.legal[0]).toContainEqual({ kind: 'player', seat: 1 });

    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.objects[pinger]!.tapped).toBe(true); // cost paid immediately
    expect(s.stack).toHaveLength(1);
    expect(s.stack[0]).toMatchObject({ kind: 'activated', name: 'Test Pinger' });

    const before = s.players[1]!.life;
    s = passUntil(s, (x) => x.stack.length === 0);
    expect(s.players[1]!.life).toBe(before - 1);
  });

  it('a cancelled activation pays no cost and leaves the source untapped', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PINGER, 40]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Pinger']);
    s = nextOwnMain(s, 0);
    const pinger = s.battlefield.find((id) => objectView(s, id).name === 'Test Pinger')!;
    s = decide(s, { kind: 'activate', objectId: pinger, abilityIndex: 0 }).state;
    s = decide(s, { kind: 'cancel' }).state;
    expect(s.objects[pinger]!.tapped).toBe(false);
    expect(s.stack).toHaveLength(0);
  });

  it('fizzles when its only target leaves before the ability resolves', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PINGER, 40]]), deck([[TEST_BEAR, 40]])));
    let s = board(r.state, 0, ['Test Pinger']);
    s = board(s, 1, ['Test Bear']);
    s = nextOwnMain(s, 0);
    const pinger = s.battlefield.find((id) => objectView(s, id).name === 'Test Pinger')!;
    const bear = s.battlefield.find((id) => objectView(s, id).name === 'Test Bear')!;

    s = decide(s, { kind: 'activate', objectId: pinger, abilityIndex: 0 }).state;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: bear }] }).state;
    expect(s.stack).toHaveLength(1);

    s = decide(s, { kind: 'pass' }).state; // seat 0 passes, priority moves to seat 1
    // seat 1 responds by getting rid of the target instead of passing — a manual
    // action does not require priority (dispatch() only checks manualAllowed)
    s = act(s, { type: 'manual.moveCard', seat: 1, objectId: bear, to: 'graveyard' }).state;
    s = decide(s, { kind: 'pass' }).state; // now seat 1 passes too — both passed, the ability resolves
    expect(s.stack).toHaveLength(0);
  });
});

describe('a sacrifice-cost ability with no target (Test Reclaimer)', () => {
  it('needs no untap — sacrifice is not a {T} cost — and resolves after the source is gone', () => {
    const r = start(twoPlayerConfig(deck([[TEST_RECLAIMER, 40]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Test Reclaimer']); // same turn it entered
    const reclaimer = s.battlefield.find((id) => objectView(s, id).name === 'Test Reclaimer')!;
    const opt = activateOptions(s)[0]!;
    expect(opt).toMatchObject({ objectId: reclaimer, needsTargets: false });

    const handBefore = s.zones[0]!.hand.length;
    const librarySizeBefore = s.zones[0]!.library.length;
    let next = decide(s, { kind: 'activate', objectId: reclaimer, abilityIndex: 0 }).state;
    expect(next.battlefield).not.toContain(reclaimer); // sacrificed immediately, as a cost
    expect(next.zones[0]!.graveyard.length).toBeGreaterThan(0);
    next = passUntil(next, (x) => x.stack.length === 0);
    expect(next.zones[0]!.hand.length).toBe(handBefore + 1); // the draw still happened
    expect(next.zones[0]!.library.length).toBe(librarySizeBefore - 1);
  });
});

describe('a tap+mana ability on a non-creature (Test Tinkerer)', () => {
  it('is usable the same turn it enters — artifacts have no summoning sickness', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TINKERER, 1], [MOUNTAIN, 39]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Tinkerer']);
    s = board(s, 0, ['Mountain']);
    const tinkerer = s.battlefield.find((id) => objectView(s, id).name === 'Test Tinkerer')!;
    expect(s.objects[tinkerer]!.summoningSick).toBe(false);

    const opt = activateOptions(s)[0]!;
    expect(opt).toMatchObject({ objectId: tinkerer, manaCost: '{1}', needsTargets: false });

    const handBefore = s.zones[0]!.hand.length;
    let next = decide(s, { kind: 'activate', objectId: tinkerer, abilityIndex: 0 }).state;
    expect(next.objects[tinkerer]!.tapped).toBe(true);
    const mountain = next.battlefield.find((id) => objectView(next, id).name === 'Mountain')!;
    expect(next.objects[mountain]!.tapped).toBe(true); // paid the {1} with the only land
    next = passUntil(next, (x) => x.stack.length === 0);
    expect(next.zones[0]!.hand.length).toBe(handBefore + 1);
  });

  it('is not offered when there is no mana to pay {1}', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TINKERER, 40]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Test Tinkerer']); // no lands on this board at all
    expect(activateOptions(s)).toEqual([]);
  });
});

describe('illegal activation attempts are refused atomically', () => {
  it('cannot activate an ability that is not in priorityOptions', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PINGER, 40]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Test Pinger']); // still summoning sick
    const pinger = s.battlefield.find((id) => objectView(s, id).name === 'Test Pinger')!;
    const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const bad = apply(s, { type: 'decide', seat: 0, decisionId: p.id, choice: { kind: 'activate', objectId: pinger, abilityIndex: 0 } as Choice });
    expect(bad.error).toMatch(/cannot activate/);
    expect(bad.state).toBe(s); // atomic
  });
});
