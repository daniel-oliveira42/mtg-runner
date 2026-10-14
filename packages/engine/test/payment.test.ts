/**
 * Mana payment (ADR-015): `planPayment`/`autoPay` prefer land and non-creature
 * sources over a creature mana dork, a controller can reserve sources ahead of
 * time (`pay.prefer`), and — when the controller asked for it
 * (`pay.confirmCreatures`) — the engine stops on a `payment` decision instead
 * of silently tapping an unreserved dork.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, mono, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  apply,
  autoPay,
  fixtures,
  objectView,
  parseManaCost,
  paysCost,
  planPayment,
  project,
  type Choice,
  type DecisionRequest,
  type GameState,
  type ManaSource,
  type Seat,
  type Target,
} from '@mtg-runner/engine';

const { deck, FOREST, MOUNTAIN, TEST_BEAR, TEST_DORK, TEST_CHANNELER, TEST_MANA_ROCK, TEST_TINKERER, TEST_GROWTH } = fixtures;

/** Advances to the seat's own next main1 with priority — the untap step in between clears summoning sickness. */
function nextOwnMain(state: GameState, seat: Seat): GameState {
  const from = state.turn.number;
  return passUntil(state, (x) => x.turn.active === seat && x.turn.number > from && x.pending?.kind === 'priority' && x.turn.step === 'main1');
}

/** Manually places named cards straight onto a seat's battlefield (from hand or library). */
function board(state: GameState, seat: Seat, names: string[]): GameState {
  let s = state;
  for (const name of names) s = place(s, seat, name);
  return s;
}

/** Guarantees a card is in hand regardless of the opening draw (mirrors activated.test.ts's helper). */
function toHand(state: GameState, seat: Seat, name: string): GameState {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return act(fixtures.showTo(state, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
}

function byName(state: GameState, name: string): number[] {
  return state.battlefield.filter((id) => objectView(state, id).name === name);
}

const priorityOf = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
const activateOptions = (s: GameState) => priorityOf(s).options.filter((o) => o.kind === 'activate');

describe('planPayment / autoPay — mana dorks are a last resort (ADR-015)', () => {
  it('taps two Forests over Test Dork even though the dork entered the battlefield first (the old bug)', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [FOREST, 39]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork', 'Forest', 'Forest']);
    s = nextOwnMain(s, 0);
    const dork = byName(s, 'Test Dork')[0]!;

    const pay = autoPay(s, 0, parseManaCost('{1}{G}'));
    expect(pay).not.toBeNull();
    expect(pay).toHaveLength(2);
    expect(pay).not.toContain(dork); // both Forests cover it — the elf stays untapped, free to block
  });

  it('reaches for a non-creature source (Test Mana Rock) before a creature dork when land alone is not enough', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [TEST_MANA_ROCK, 1], [MOUNTAIN, 38]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork', 'Test Mana Rock', 'Mountain']);
    s = nextOwnMain(s, 0);
    const dork = byName(s, 'Test Dork')[0]!;
    const rock = byName(s, 'Test Mana Rock')[0]!;
    const mountain = byName(s, 'Mountain')[0]!;

    const pay = autoPay(s, 0, parseManaCost('{2}'));
    expect(pay).not.toBeNull();
    expect(new Set(pay)).toEqual(new Set([mountain, rock]));
    expect(pay).not.toContain(dork);
  });

  it('among creature dorks, taps the smaller body first', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 2], [FOREST, 38]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork', 'Test Dork']);
    s = nextOwnMain(s, 0);
    const [dorkA, dorkB] = byName(s, 'Test Dork');
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: dorkB!, counter: '+1/+1', count: 3 }).state; // dorkB is now 4/4

    expect(planPayment(s, 0, parseManaCost('{G}'))).toEqual([dorkA]);
  });

  it('returns null when no combination of untapped sources pays the cost', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(FOREST)));
    expect(planPayment(r.state, 0, parseManaCost('{2}{G}{G}'))).toBeNull();
  });
});

describe('prefer — reserving sources ahead of time', () => {
  it('an explicitly reserved dork is used even though a land would normally be preferred', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [FOREST, 39]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork', 'Forest', 'Forest']);
    s = nextOwnMain(s, 0);
    const dork = byName(s, 'Test Dork')[0]!;

    expect(planPayment(s, 0, parseManaCost('{G}'), { prefer: [dork] })).toEqual([dork]);
  });

  it('reserving more sources than the cost needs does not tap the surplus', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(FOREST)));
    const s = board(r.state, 0, ['Forest', 'Forest']);
    const [f1, f2] = byName(s, 'Forest');

    expect(planPayment(s, 0, parseManaCost('{G}'), { prefer: [f1!, f2!] })).toEqual([f1]);
  });

  it('a useless reservation (a Mountain for a {G} cost) is ignored, not an error', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 1], [FOREST, 39]]), deck([[FOREST, 40]])));
    const s = board(r.state, 0, ['Mountain', 'Forest']);
    const mountain = byName(s, 'Mountain')[0]!;
    const forest = byName(s, 'Forest')[0]!;

    expect(planPayment(s, 0, parseManaCost('{G}'), { prefer: [mountain] })).toEqual([forest]);
  });
});

describe('paysCost — exact payment (color-correct, no slack)', () => {
  it('accepts a set that matches the cost exactly', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 1], [FOREST, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Mountain', 'Forest']);
    const sources: ManaSource[] = [
      { objectId: byName(s, 'Mountain')[0]!, mana: [['R']], land: true, creature: false },
      { objectId: byName(s, 'Forest')[0]!, mana: [['G']], land: true, creature: false },
    ];
    expect(paysCost(parseManaCost('{1}{G}'), sources)).toBe(true);
  });

  it('rejects a set that cannot cover the cost', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(FOREST)));
    const s = board(r.state, 0, ['Forest']);
    const forest = byName(s, 'Forest')[0]!;
    expect(paysCost(parseManaCost('{1}{G}'), [{ objectId: forest, mana: [['G']], land: true, creature: false }])).toBe(false);
  });

  it('rejects a set of the right size but the wrong colors', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 2], [FOREST, 38]]), mono(FOREST)));
    const s = board(r.state, 0, ['Mountain', 'Mountain']);
    const [m1, m2] = byName(s, 'Mountain');
    expect(
      paysCost(parseManaCost('{G}{G}'), [
        { objectId: m1!, mana: [['R']], land: true, creature: false },
        { objectId: m2!, mana: [['R']], land: true, creature: false },
      ]),
    ).toBe(false);
  });
});

describe('confirmCreatures — asking before tapping an unreserved dork', () => {
  function setup() {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [TEST_BEAR, 1], [FOREST, 1], [MOUNTAIN, 37]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork', 'Forest']);
    s = nextOwnMain(s, 0);
    const dork = byName(s, 'Test Dork')[0]!;
    const forest = byName(s, 'Forest')[0]!;
    s = toHand(s, 0, 'Test Bear');
    const bear = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Bear')!;
    return { s, dork, forest, bear };
  }

  it('opens a payment decision with the plan already suggested, and pays nothing yet', () => {
    const { s, dork, forest, bear } = setup();
    const next = decide(s, { kind: 'cast', objectId: bear, pay: { confirmCreatures: true } }).state;

    expect(next.pending!.kind).toBe('payment');
    const p = next.pending as Extract<DecisionRequest, { kind: 'payment' }>;
    expect(p.context).toMatchObject({ kind: 'cast', objectId: bear, fromZone: 'hand' });
    expect(new Set(p.suggested)).toEqual(new Set([dork, forest]));
    expect(next.stack).toHaveLength(0);
    expect(next.zones[0]!.hand).toContain(bear); // untouched — nothing paid, card still in hand
    expect(next.objects[dork]!.tapped).toBe(false);
    expect(next.objects[forest]!.tapped).toBe(false);
  });

  it('confirming the suggestion pays it and casts the spell', () => {
    const { s, dork, forest, bear } = setup();
    let next = decide(s, { kind: 'cast', objectId: bear, pay: { confirmCreatures: true } }).state;
    next = decide(next, { kind: 'payment', sources: [dork, forest] }).state;

    expect(next.stack).toHaveLength(1);
    expect(next.objects[dork]!.tapped).toBe(true);
    expect(next.objects[forest]!.tapped).toBe(true);
  });

  it('an exact answer of the wrong size is refused atomically', () => {
    const { s, forest, bear } = setup();
    const asked = decide(s, { kind: 'cast', objectId: bear, pay: { confirmCreatures: true } }).state;
    const p = asked.pending as Extract<DecisionRequest, { kind: 'payment' }>;
    const bad = apply(asked, { type: 'decide', seat: 0, decisionId: p.id, choice: { kind: 'payment', sources: [forest] } as Choice });
    expect(bad.error).toMatch(/cannot pay/);
    expect(bad.state).toBe(asked); // atomic
  });

  it('cancelling returns to priority with the card still in hand and nothing tapped', () => {
    const { s, dork, forest, bear } = setup();
    const asked = decide(s, { kind: 'cast', objectId: bear, pay: { confirmCreatures: true } }).state;
    const next = decide(asked, { kind: 'cancel' }).state;

    expect(next.pending!.kind).toBe('priority');
    expect(next.zones[0]!.hand).toContain(bear);
    expect(next.objects[dork]!.tapped).toBe(false);
    expect(next.objects[forest]!.tapped).toBe(false);
  });

  it('does not ask at all when land alone covers the cost', () => {
    const r = start(twoPlayerConfig(deck([[TEST_BEAR, 1], [FOREST, 2], [MOUNTAIN, 37]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Forest', 'Forest']);
    s = nextOwnMain(s, 0); // sorcery-speed cast — needs main1/main2, not wherever start() left priority
    s = toHand(s, 0, 'Test Bear');
    const bear = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Bear')!;

    const next = decide(s, { kind: 'cast', objectId: bear, pay: { confirmCreatures: true } }).state;
    expect(next.pending!.kind).not.toBe('payment');
    expect(next.stack).toHaveLength(1);
  });

  it('a reserved dork is tapped without opening a payment decision', () => {
    const { s, dork, forest, bear } = setup();
    const next = decide(s, { kind: 'cast', objectId: bear, pay: { prefer: [dork], confirmCreatures: true } }).state;

    expect(next.pending!.kind).not.toBe('payment');
    expect(next.stack).toHaveLength(1);
    expect(next.objects[dork]!.tapped).toBe(true);
    expect(next.objects[forest]!.tapped).toBe(true);
  });
});

describe('payment after targets', () => {
  it('preserves the chosen targets through the payment decision', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [TEST_GROWTH, 1], [TEST_BEAR, 1], [MOUNTAIN, 37]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Dork', 'Test Bear']); // Test Bear is a legal target, not a mana source
    s = nextOwnMain(s, 0);
    const dork = byName(s, 'Test Dork')[0]!;
    const bear = byName(s, 'Test Bear')[0]!;
    s = toHand(s, 0, 'Test Growth');
    const growth = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Growth')!;

    let next = decide(s, { kind: 'cast', objectId: growth, pay: { confirmCreatures: true } }).state;
    expect(next.pending!.kind).toBe('targets');
    next = decide(next, { kind: 'targets', targets: [{ kind: 'object', objectId: bear } satisfies Target] }).state;

    expect(next.pending!.kind).toBe('payment'); // Test Dork is the only source — no land on this board
    const p = next.pending as Extract<DecisionRequest, { kind: 'payment' }>;
    expect(p.context.targets).toEqual([{ kind: 'object', objectId: bear }]);

    next = decide(next, { kind: 'payment', sources: [dork] }).state;
    expect(next.stack).toHaveLength(1);
    expect(next.stack[0]!.targets).toEqual([{ kind: 'object', objectId: bear }]);
  });
});

describe('activated abilities go through the same payment flow', () => {
  it('Test Tinkerer paid by a dork opens a payment decision; cancelling leaves both untapped', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TINKERER, 1], [TEST_DORK, 1], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Tinkerer', 'Test Dork']);
    s = nextOwnMain(s, 0);
    const tinkerer = byName(s, 'Test Tinkerer')[0]!;
    const dork = byName(s, 'Test Dork')[0]!;

    const asked = decide(s, { kind: 'activate', objectId: tinkerer, abilityIndex: 0, pay: { confirmCreatures: true } }).state;
    expect(asked.pending!.kind).toBe('payment');
    const p = asked.pending as Extract<DecisionRequest, { kind: 'payment' }>;
    expect(p.context).toMatchObject({ kind: 'activate', objectId: tinkerer, abilityIndex: 0 });
    expect(asked.objects[tinkerer]!.tapped).toBe(false);
    expect(asked.objects[dork]!.tapped).toBe(false);

    const cancelled = decide(asked, { kind: 'cancel' }).state;
    expect(cancelled.objects[tinkerer]!.tapped).toBe(false);
    expect(cancelled.objects[dork]!.tapped).toBe(false);
    expect(cancelled.stack).toHaveLength(0);
  });
});

describe('Test Channeler — a mana dork with a second, {N},{T} ability (ADR-015)', () => {
  it('pays its own {1} cost with a Forest, never with itself', () => {
    const r = start(twoPlayerConfig(deck([[TEST_CHANNELER, 1], [FOREST, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Channeler', 'Forest']);
    s = nextOwnMain(s, 0);
    const channeler = byName(s, 'Test Channeler')[0]!;
    const forest = byName(s, 'Forest')[0]!;

    const next = decide(s, { kind: 'activate', objectId: channeler, abilityIndex: 1 }).state;
    expect(next.objects[channeler]!.tapped).toBe(true); // paid its own {T}
    expect(next.objects[forest]!.tapped).toBe(true); // paid the {1} — not the channeler tapping itself twice
    expect(next.stack).toHaveLength(1);
  });

  it('is not offered when there is no other source to pay {1}', () => {
    const r = start(twoPlayerConfig(mono(TEST_CHANNELER), mono(FOREST)));
    let s = board(r.state, 0, ['Test Channeler']);
    s = nextOwnMain(s, 0);
    expect(activateOptions(s)).toEqual([]);
  });
});

describe('view exposes manaSources publicly (ADR-015)', () => {
  it('excludes a summoning-sick dork, and a tapped one, the same for every viewer', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [FOREST, 39]]), deck([[FOREST, 40]])));
    let s = board(r.state, 0, ['Test Dork']);
    const dork = byName(s, 'Test Dork')[0]!;

    expect(project(s, 0).players[0]!.manaSources.map((m) => m.objectId)).not.toContain(dork); // summoning sick

    s = nextOwnMain(s, 0);
    const view1 = project(s, 1); // public info — visible from the OTHER seat too
    expect(view1.players[0]!.manaSources.map((m) => m.objectId)).toContain(dork);

    s = act(s, { type: 'manual.tap', seat: 0, objectId: dork, tapped: true }).state;
    expect(project(s, 0).players[0]!.manaSources.map((m) => m.objectId)).not.toContain(dork);
  });
});
