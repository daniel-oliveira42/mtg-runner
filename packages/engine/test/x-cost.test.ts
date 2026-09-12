/**
 * X in mana costs (ADR-025): parsing/folding, the safety invariant that a raw
 * `{X}` cost can never reach payment, the `chooseX` decision (CR 601.2b/
 * 602.2b — before targets, before the cost), and the cards that motivated it:
 * Test Blaze (damage), Test Pact (draw + life loss), Test Wastes Call
 * (tokens), Test Cinder (an activated ability with X + tap + sacrifice).
 */
import { describe, expect, it } from 'vitest';
import { act, atStep, decide, mono, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  affordableX,
  fixtures,
  formatManaCost,
  manaValue,
  objectView,
  parseManaCost,
  paysCost,
  planPayment,
  project,
  unsupportedScriptFeatures,
  withX,
  type DecisionRequest,
  type GameState,
  type ManaSource,
  type Seat,
} from '@mtg-runner/engine';

const { deck, FOREST, MOUNTAIN, PLAINS, SWAMP, TEST_BLAZE, TEST_CINDER, TEST_COMMANDER_X, TEST_DOUBLE_X, TEST_OBELISK, TEST_PACT, TEST_WASTES_CALL } = fixtures;

function board(state: GameState, seat: Seat, names: string[]): GameState {
  let s = state;
  for (const name of names) s = place(s, seat, name);
  return s;
}

function byName(state: GameState, name: string): number[] {
  return state.battlefield.filter((id) => objectView(state, id).name === name);
}

const sourcesOf = (state: GameState, seat: Seat): ManaSource[] => project(state, seat).players[seat]!.manaSources;

describe('parseManaCost / formatManaCost / manaValue — X is its own field (ADR-025)', () => {
  it('separates X from unsupported', () => {
    const c = parseManaCost('{X}{R}');
    expect(c.x).toBe(1);
    expect(c.unsupported).toEqual([]);
  });

  it('{X}{X}{B} counts two X symbols', () => {
    expect(parseManaCost('{X}{X}{B}').x).toBe(2);
  });

  it('hybrid, phyrexian and snow still land in unsupported', () => {
    expect(parseManaCost('{2/W}').unsupported).toEqual(['2/W']);
    expect(parseManaCost('{W/P}').unsupported).toEqual(['W/P']);
    expect(parseManaCost('{S}').unsupported).toEqual(['S']);
  });

  it('manaValue ignores X (CR 202.3b: X is 0 off the stack)', () => {
    expect(manaValue(parseManaCost('{X}{R}'))).toBe(1);
    expect(manaValue(parseManaCost('{X}{X}{R}'))).toBe(1);
  });

  it('formatManaCost round-trips {X}', () => {
    expect(formatManaCost(parseManaCost('{X}{X}{R}'))).toBe('{X}{X}{R}');
  });
});

describe('withX', () => {
  it('folds the chosen value into generic, once per {X} symbol', () => {
    const folded = withX(parseManaCost('{X}{X}{R}'), 3);
    expect(folded.generic).toBe(6);
    expect(folded.x).toBe(0);
    expect(folded.pips.R).toBe(1);
  });

  it('rejects a negative or non-integer X', () => {
    const cost = parseManaCost('{X}{R}');
    expect(() => withX(cost, -1)).toThrow();
    expect(() => withX(cost, 1.5)).toThrow();
  });
});

describe('safety invariant — a raw {X} cost is never payable (ADR-025)', () => {
  it('paysCost refuses x > 0 even against abundant sources', () => {
    const sources: ManaSource[] = Array.from({ length: 10 }, (_, i) => ({ objectId: i, mana: [['R']], land: true, creature: false }));
    expect(paysCost(parseManaCost('{X}'), sources)).toBe(false);
  });

  it('planPayment refuses x > 0 (would otherwise look free: manaValue({X}) === 0)', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 40]]), mono(FOREST)));
    let s = r.state;
    for (let i = 0; i < 5; i++) s = place(s, 0, 'Mountain');
    expect(planPayment(s, 0, parseManaCost('{X}'))).toBeNull();
  });
});

describe('affordableX', () => {
  it('starts at 0 and rises with available mana', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 40]]), mono(FOREST)));
    let s = board(r.state, 0, ['Mountain', 'Mountain', 'Mountain']);
    const base = parseManaCost('{X}{R}');
    expect(affordableX(s, 0, base)).toEqual([0, 1, 2]);
  });

  it('a single source is enough for X=0 even when it cannot afford X=1', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 40]]), mono(FOREST)));
    const s = board(r.state, 0, ['Mountain']);
    expect(affordableX(s, 0, parseManaCost('{X}{R}'))).toEqual([0]);
  });

  it('a multi-mana source (Test Obelisk) feeds X like any other mana', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_OBELISK, 20]]), mono(FOREST)));
    const s = board(r.state, 0, ['Mountain', 'Test Obelisk']);
    // Mountain ({R}) + Test Obelisk ({C}{C}) = 3 mana total, 1 of which pays {R}.
    expect(affordableX(s, 0, parseManaCost('{X}{R}'))).toEqual([0, 1, 2]);
  });

  it('{X}{X}{R} — each point of X costs two generic', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 40]]), mono(FOREST)));
    const s = board(r.state, 0, ['Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain']);
    expect(affordableX(s, 0, parseManaCost(TEST_DOUBLE_X.faces[0]!.manaCost))).toEqual([0, 1, 2]);
  });
});

describe('casting with X — Test Blaze ({X}{R}, deals X damage)', () => {
  function setup(mountains: number) {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_BLAZE, 20]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, Array(mountains).fill('Mountain'));
    return s;
  }

  it('order is priority → chooseX → targets, and X survives onto the stack', () => {
    const s = setup(3);
    const bolt = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Blaze')!;
    const opts = s.pending!.kind === 'priority' ? s.pending!.options : [];
    const cast = opts.find((o) => o.kind === 'cast' && o.objectId === bolt);
    expect(cast && cast.kind === 'cast' && cast.x).toBe(1);

    const chooseX = decide(s, { kind: 'cast', objectId: bolt });
    expect(chooseX.pending!.kind).toBe('chooseX');
    const xp = chooseX.pending as Extract<DecisionRequest, { kind: 'chooseX' }>;
    expect(xp.options).toEqual([0, 1, 2]);

    const targeting = decide(chooseX.state, { kind: 'chooseX', x: 2 });
    expect(targeting.pending!.kind).toBe('targets');

    const cast2 = decide(targeting.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    expect(cast2.state.stack).toHaveLength(1);
    expect(project(cast2.state, 'god').stack[0]!.x).toBe(2);

    const resolved = passUntil(cast2.state, (x) => x.stack.length === 0);
    expect(resolved.players[1]!.life).toBe(18); // freeform starts at 20 (CR/ADR default), X=2
  });

  it('X=0 is legal and does nothing', () => {
    const s = setup(1);
    const bolt = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Blaze')!;
    const chooseX = decide(s, { kind: 'cast', objectId: bolt });
    const targeting = decide(chooseX.state, { kind: 'chooseX', x: 0 });
    const cast = decide(targeting.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    expect(cast.steps.some((st) => st.event.type === 'damageDealt')).toBe(false);
    const resolved = passUntil(cast.state, (x) => x.stack.length === 0);
    expect(resolved.players[1]!.life).toBe(20);
  });

  it('cancelling chooseX returns to priority with nothing tapped and the card still in hand', () => {
    const s = setup(3);
    const bolt = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Blaze')!;
    const chooseX = decide(s, { kind: 'cast', objectId: bolt });
    const cancelled = decide(chooseX.state, { kind: 'cancel' });
    expect(cancelled.pending!.kind).toBe('priority');
    expect(cancelled.state.zones[0]!.hand).toContain(bolt);
    expect(sourcesOf(cancelled.state, 0).every((src) => !cancelled.state.objects[src.objectId]!.tapped)).toBe(true);
  });

  it('an X outside the enumerated options is rejected atomically', () => {
    const s = setup(1);
    const bolt = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Blaze')!;
    const chooseX = decide(s, { kind: 'cast', objectId: bolt });
    expect(() => decide(chooseX.state, { kind: 'chooseX', x: 5 })).toThrow();
  });
});

describe('casting with X — effects that read it (Test Pact, Test Wastes Call)', () => {
  it('Test Pact draws X cards and loses X life from the same X', () => {
    const r = start(twoPlayerConfig(deck([[SWAMP, 20], [TEST_PACT, 20]]), deck([[FOREST, 40]])));
    const s = board(passUntil(r.state, atStep(0, 'main1')), 0, ['Swamp', 'Swamp', 'Swamp', 'Swamp']);
    const pact = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Pact')!;
    const chooseX = decide(s, { kind: 'cast', objectId: pact });
    const targeting = decide(chooseX.state, { kind: 'chooseX', x: 2 });
    const cast = decide(targeting.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    const before = cast.state.zones[1]!.library.length;
    const resolved = passUntil(cast.state, (x) => x.stack.length === 0);
    expect(resolved.zones[1]!.library.length).toBe(before - 2);
    expect(resolved.players[1]!.life).toBe(18);
  });

  it('Test Wastes Call creates X tokens', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [TEST_WASTES_CALL, 20]]), mono(FOREST)));
    const s = board(passUntil(r.state, atStep(0, 'main1')), 0, ['Plains', 'Plains', 'Plains', 'Plains']);
    const call = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Wastes Call')!;
    const chooseX = decide(s, { kind: 'cast', objectId: call });
    const cast = decide(chooseX.state, { kind: 'chooseX', x: 3 });
    const resolved = passUntil(cast.state, (x) => x.stack.length === 0);
    expect(resolved.battlefield.filter((id) => objectView(resolved, id).name === 'Test Warrior')).toHaveLength(3);
  });
});

describe('commander tax stacks with X (Test X Commander, {X}{G})', () => {
  it('the second cast offers fewer values of X once the tax eats into the same mana', () => {
    const r = start(
      twoPlayerConfig(deck([[FOREST, 39]], [TEST_COMMANDER_X]), mono(MOUNTAIN), { format: 'commander' }),
    );
    // 10 untapped Forests, placed once — the two measurements below share this
    // same pool (minus the one Forest the first cast actually taps for {G}),
    // so the drop between them is exactly the +2 commander tax.
    let s = board(passUntil(r.state, atStep(0, 'main1')), 0, Array(10).fill('Forest'));
    const cmd = (s.pending!.kind === 'priority' ? s.pending!.options : []).find((o) => o.kind === 'cast' && o.fromZone === 'command')!;
    const chooseX = decide(s, { kind: 'cast', objectId: (cmd as { objectId: number }).objectId });
    const first = (chooseX.pending as Extract<DecisionRequest, { kind: 'chooseX' }>).options;
    expect(first).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const cast = decide(chooseX.state, { kind: 'chooseX', x: 0 });
    s = passUntil(cast.state, (x) => x.stack.length === 0);
    const onField = byName(s, 'Test X Commander')[0]!;
    // "Kill" it (M0 auto-return to the command zone) and recast with the mana left over.
    const killed = act(s, { type: 'manual.addModifier', seat: 0, objectId: onField, modifier: { toughness: -3, until: null } });
    const again = (killed.state.pending!.kind === 'priority' ? killed.state.pending!.options : []).find((o) => o.kind === 'cast' && o.fromZone === 'command')!;
    const chooseX2 = decide(killed.state, { kind: 'cast', objectId: (again as { objectId: number }).objectId });
    const second = (chooseX2.pending as Extract<DecisionRequest, { kind: 'chooseX' }>).options;
    // One Forest already spent on the first {G}, and now +2 generic from the tax: 9 untapped
    // Forests, minus 1 for the G pip, minus 2 for the tax = max X of 6.
    expect(second).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('activated ability with X — Test Cinder ({X}{R}, {T}, Sacrifice)', () => {
  it('the {R} pip and X draw from the same mana pool', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_CINDER, 20]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Cinder', 'Mountain']);
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > r.state.turn.number && x.pending?.kind === 'priority' && x.turn.step === 'main1');
    const cinder = byName(s, 'Test Cinder')[0]!;
    const opts = s.pending!.kind === 'priority' ? s.pending!.options : [];
    const activate = opts.find((o) => o.kind === 'activate' && o.objectId === cinder)!;
    expect(activate.kind === 'activate' && activate.x).toBe(1);
    const chooseX = decide(s, { kind: 'activate', objectId: cinder, abilityIndex: (activate as { abilityIndex: number }).abilityIndex });
    // Cinder isn't itself a mana source, so `exclude` (it can't tap for its own {T} AND supply
    // mana) removes nothing here — with a single Mountain, {R} spends the only mana there is.
    expect((chooseX.pending as Extract<DecisionRequest, { kind: 'chooseX' }>).options).toEqual([0]);
  });

  it('a second Mountain leaves one mana over for X', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_CINDER, 20]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Cinder', 'Mountain', 'Mountain']);
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > r.state.turn.number && x.pending?.kind === 'priority' && x.turn.step === 'main1');
    const cinder = byName(s, 'Test Cinder')[0]!;
    const opts = s.pending!.kind === 'priority' ? s.pending!.options : [];
    const activate = opts.find((o) => o.kind === 'activate' && o.objectId === cinder)!;
    const chooseX = decide(s, { kind: 'activate', objectId: cinder, abilityIndex: (activate as { abilityIndex: number }).abilityIndex });
    expect((chooseX.pending as Extract<DecisionRequest, { kind: 'chooseX' }>).options).toEqual([0, 1]);
  });

  it('resolves with the paid X even after sacrificing itself (CR 602.2h)', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_CINDER, 20]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Cinder', 'Mountain', 'Mountain', 'Mountain']);
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > r.state.turn.number && x.pending?.kind === 'priority' && x.turn.step === 'main1');
    const cinder = byName(s, 'Test Cinder')[0]!;
    const opts = s.pending!.kind === 'priority' ? s.pending!.options : [];
    const activate = opts.find((o) => o.kind === 'activate' && o.objectId === cinder)!;
    const chooseX = decide(s, { kind: 'activate', objectId: cinder, abilityIndex: (activate as { abilityIndex: number }).abilityIndex });
    const targeting = decide(chooseX.state, { kind: 'chooseX', x: 1 });
    const activated = decide(targeting.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    // Sacrificed as part of activating (CR 602.2h): gone from the battlefield before the ability even resolves.
    expect(activated.state.battlefield).not.toContain(cinder);
    expect(activated.state.zones[0]!.graveyard).toHaveLength(1);
    const resolved = passUntil(activated.state, (x) => x.stack.length === 0);
    expect(resolved.players[1]!.life).toBe(19);
  });
});

describe('unsupportedScriptFeatures — X in an activated ability cost (ADR-025)', () => {
  it('accepts {X} in an activated ability cost', () => {
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'activated', cost: { mana: '{X}{R}', tap: true }, effect: { op: 'dealDamage', amount: 'x', to: { target: 0 } }, targets: [{ kind: 'any' }] }],
      }),
    ).toEqual([]);
  });

  it('still refuses hybrid in an activated ability cost', () => {
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'activated', cost: { mana: '{2/W}', tap: true }, effect: { op: 'draw', player: 'controller', count: 1 } }],
      }),
    ).toEqual(['unsupported mana symbol {2/W} in an activated ability cost']);
  });
});
