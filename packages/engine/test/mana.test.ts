/**
 * Real-deck mana (ADR-022): more than one mana per tap (TEST_OBELISK),
 * colorless `{C}` on both sides of a payment (TEST_OBELISK/TEST_SENTINEL),
 * "one mana of any color" (TEST_NEXUS/TEST_PLUMAGE) and a land that produces
 * only through its script (TEST_NEXUS has no basic land type).
 *
 * What each of these breaks is the same invariant: "one source pays one mana".
 */
import { describe, expect, it } from 'vitest';
import { act, decide, mono, multiplayerConfig, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  autoPay,
  fixtures,
  objectView,
  parseManaCost,
  paysCost,
  planPayment,
  project,
  unsupportedScriptFeatures,
  type DecisionRequest,
  type GameState,
  type ManaSource,
  type Seat,
} from '@mtg-runner/engine';

const {
  deck,
  FOREST,
  ISLAND,
  MOUNTAIN,
  PLAINS,
  SWAMP,
  TEST_ANGEL,
  TEST_BEAR,
  TEST_COMMAND_TOWER,
  TEST_COMMANDER,
  TEST_COMMANDER_COLORLESS,
  TEST_DORK,
  TEST_FELLWAR_STONE,
  TEST_GROVE,
  TEST_NEXUS,
  TEST_OBELISK,
  TEST_PLUMAGE,
  TEST_REFLECTING_POOL,
  TEST_SENTINEL,
  TEST_TINKERER,
} = fixtures;

/** Advances to the seat's own next main1 with priority — the untap step in between clears summoning sickness. */
function nextOwnMain(state: GameState, seat: Seat): GameState {
  const from = state.turn.number;
  return passUntil(state, (x) => x.turn.active === seat && x.turn.number > from && x.pending?.kind === 'priority' && x.turn.step === 'main1');
}

function board(state: GameState, seat: Seat, names: string[]): GameState {
  let s = state;
  for (const name of names) s = place(s, seat, name);
  return s;
}

function toHand(state: GameState, seat: Seat, name: string): GameState {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return act(fixtures.showTo(state, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
}

function byName(state: GameState, name: string): number[] {
  return state.battlefield.filter((id) => objectView(state, id).name === name);
}

const sourcesOf = (state: GameState, seat: Seat): ManaSource[] => project(state, seat).players[seat]!.manaSources;
const sourceFor = (state: GameState, seat: Seat, objectId: number) => sourcesOf(state, seat).find((s) => s.objectId === objectId);

describe('parseManaCost — {C} is a mana type, not an unsupported symbol', () => {
  it('parses {C} as its own pip and counts it in the mana value', () => {
    const cost = parseManaCost('{1}{C}');
    expect(cost.pips.C).toBe(1);
    expect(cost.generic).toBe(1);
    expect(cost.unsupported).toEqual([]);
  });

  it('still refuses hybrid, and X is its own field now (ADR-025)', () => {
    const x = parseManaCost('{X}{R}');
    expect(x.x).toBe(1);
    expect(x.unsupported).toEqual([]);
    expect(parseManaCost('{2/W}').unsupported).toEqual(['2/W']);
  });
});

describe('manaSources — a source is worth the mana it makes, not one', () => {
  it('reports two colorless mana for a Sol Ring-shaped rock', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Obelisk']);
    const obelisk = byName(s, 'Test Obelisk')[0]!;

    expect(sourceFor(s, 0, obelisk)!.mana).toEqual([['C'], ['C']]);
  });

  it('reads a land with no basic land type from its script alone', () => {
    const r = start(twoPlayerConfig(deck([[TEST_NEXUS, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Nexus']);
    const nexus = byName(s, 'Test Nexus')[0]!;

    const src = sourceFor(s, 0, nexus)!;
    expect(src.land).toBe(true);
    expect(src.mana).toEqual([['W', 'U', 'B', 'R', 'G']]);
  });

  it('still gates an "any color" creature dork on summoning sickness', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PLUMAGE, 1], [FOREST, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Plumage']);
    const bird = byName(s, 'Test Plumage')[0]!;

    expect(sourceFor(s, 0, bird)).toBeUndefined();
    s = nextOwnMain(s, 0);
    expect(sourceFor(s, 0, bird)!.creature).toBe(true);
  });
});

describe('planPayment — one tap can close a two-mana cost', () => {
  it('pays {2} with the rock alone instead of two lands it does not need', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Obelisk', 'Mountain', 'Mountain']);
    s = nextOwnMain(s, 0);
    const obelisk = byName(s, 'Test Obelisk')[0]!;

    expect(autoPay(s, 0, parseManaCost('{2}'))).toEqual([obelisk]);
  });

  it('leaves the rock alone for a one-mana cost a land can pay', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Obelisk', 'Mountain']);
    s = nextOwnMain(s, 0);
    const mountain = byName(s, 'Mountain')[0]!;

    expect(autoPay(s, 0, parseManaCost('{1}'))).toEqual([mountain]);
  });

  it('spends the rock on a one-mana cost when it is the only source, wasting the surplus', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Obelisk']);
    s = nextOwnMain(s, 0);
    const obelisk = byName(s, 'Test Obelisk')[0]!;

    expect(autoPay(s, 0, parseManaCost('{1}'))).toEqual([obelisk]);
  });

  it('cannot pay a {C} pip with colored mana, only with colorless', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Mountain', 'Mountain']);
    s = nextOwnMain(s, 0);
    expect(autoPay(s, 0, parseManaCost('{1}{C}'))).toBeNull();

    s = board(s, 0, ['Test Obelisk']); // an artifact, so it is never summoning sick
    const obelisk = byName(s, 'Test Obelisk')[0]!;
    const pay = autoPay(s, 0, parseManaCost('{1}{C}'))!;
    expect(pay).toContain(obelisk); // the only source that can make {C} — and it also covers the {1}
    expect(pay).toEqual([obelisk]);
  });

  it('keeps the flexible source untapped when a single-color land pays the same pip', () => {
    const r = start(twoPlayerConfig(deck([[TEST_NEXUS, 1], [FOREST, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Nexus', 'Forest']);
    s = nextOwnMain(s, 0);
    const forest = byName(s, 'Forest')[0]!;

    expect(autoPay(s, 0, parseManaCost('{G}'))).toEqual([forest]);
  });

  it('pays two different colored pips with two "any color" sources', () => {
    const r = start(twoPlayerConfig(deck([[TEST_NEXUS, 2], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Nexus', 'Test Nexus']);
    s = nextOwnMain(s, 0);
    const [n1, n2] = byName(s, 'Test Nexus');

    expect(new Set(autoPay(s, 0, parseManaCost('{W}{U}')))).toEqual(new Set([n1, n2]));
    expect(autoPay(s, 0, parseManaCost('{W}{U}{B}'))).toBeNull(); // two sources, three pips
  });
});

describe('paysCost — minimal instead of same-sized (ADR-022)', () => {
  function setup() {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [FOREST, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Obelisk', 'Forest']);
    s = nextOwnMain(s, 0);
    return { s, obelisk: byName(s, 'Test Obelisk')[0]!, forest: byName(s, 'Forest')[0]! };
  }

  it('accepts a single two-mana source for a two-mana cost', () => {
    const { s, obelisk } = setup();
    expect(paysCost(parseManaCost('{2}'), [sourceFor(s, 0, obelisk)!])).toBe(true);
  });

  it('accepts a two-mana source for a one-mana cost — the surplus is simply lost', () => {
    const { s, obelisk } = setup();
    expect(paysCost(parseManaCost('{1}'), [sourceFor(s, 0, obelisk)!])).toBe(true);
  });

  it('rejects a set with a source the others make unnecessary', () => {
    const { s, obelisk, forest } = setup();
    const chosen = [sourceFor(s, 0, obelisk)!, sourceFor(s, 0, forest)!];
    expect(paysCost(parseManaCost('{1}'), chosen)).toBe(false); // the Forest alone pays it
    expect(paysCost(parseManaCost('{2}{G}'), chosen)).toBe(true); // now both are needed
  });

  it('matches an "any color" mana onto the pip that needs it', () => {
    const r = start(twoPlayerConfig(deck([[TEST_NEXUS, 1], [PLAINS, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Nexus', 'Plains']);
    s = nextOwnMain(s, 0);
    const chosen = [sourceFor(s, 0, byName(s, 'Test Nexus')[0]!)!, sourceFor(s, 0, byName(s, 'Plains')[0]!)!];

    expect(paysCost(parseManaCost('{W}{U}'), chosen)).toBe(true); // Plains on {W}, Nexus on {U}
    expect(paysCost(parseManaCost('{U}{U}'), chosen)).toBe(false); // the Plains can only make {W}
  });
});

describe('casting with the new sources', () => {
  it('casts a {1}{C} creature off a single two-mana rock', () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [TEST_SENTINEL, 1], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Obelisk']);
    s = nextOwnMain(s, 0);
    s = toHand(s, 0, 'Test Sentinel');
    const sentinel = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Sentinel')!;
    const obelisk = byName(s, 'Test Obelisk')[0]!;

    const option = (s.pending as Extract<DecisionRequest, { kind: 'priority' }>).options.find(
      (o) => o.kind === 'cast' && o.objectId === sentinel,
    );
    expect(option).toBeDefined(); // before ADR-022 the {C} pip alone made this unpayable

    const next = decide(s, { kind: 'cast', objectId: sentinel }).state;
    expect(next.stack).toHaveLength(1);
    expect(next.objects[obelisk]!.tapped).toBe(true);
  });

  it('still asks before tapping an unreserved "any color" dork (ADR-015 survives the new schema)', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PLUMAGE, 1], [TEST_BEAR, 1], [FOREST, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Plumage', 'Forest']);
    s = nextOwnMain(s, 0);
    s = toHand(s, 0, 'Test Bear');
    const bear = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Bear')!;
    const bird = byName(s, 'Test Plumage')[0]!;

    const asked = decide(s, { kind: 'cast', objectId: bear, pay: { confirmCreatures: true } }).state;
    expect(asked.pending!.kind).toBe('payment');
    const p = asked.pending as Extract<DecisionRequest, { kind: 'payment' }>;
    expect(p.suggested).toContain(bird);

    const paid = decide(asked, { kind: 'payment', sources: p.suggested }).state;
    expect(paid.stack).toHaveLength(1);
  });

  it("pays an activated ability's mana cost with a two-mana rock", () => {
    const r = start(twoPlayerConfig(deck([[TEST_OBELISK, 1], [TEST_TINKERER, 1], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Obelisk', 'Test Tinkerer']);
    s = nextOwnMain(s, 0);
    const tinkerer = byName(s, 'Test Tinkerer')[0]!;
    const obelisk = byName(s, 'Test Obelisk')[0]!;

    const next = decide(s, { kind: 'activate', objectId: tinkerer, abilityIndex: 0 }).state;
    expect(next.objects[tinkerer]!.tapped).toBe(true);
    expect(next.objects[obelisk]!.tapped).toBe(true);
    expect(next.stack).toHaveLength(1);
  });
});

describe('unsupportedScriptFeatures — what the mana schema accepts now', () => {
  it('accepts more than one mana per activation', () => {
    expect(unsupportedScriptFeatures({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 2, types: ['C'] }] }] })).toEqual([]);
  });

  it('accepts one mana with five type options', () => {
    expect(
      unsupportedScriptFeatures({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }] }] }),
    ).toEqual([]);
  });

  it('rejects a yield of no mana and a yield of no types', () => {
    expect(unsupportedScriptFeatures({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: [] }] })).not.toEqual([]);
    expect(unsupportedScriptFeatures({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 0, types: ['C'] }] }] })).not.toEqual([]);
    expect(unsupportedScriptFeatures({ abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: [] }] }] })).not.toEqual([]);
  });

  it('rejects two mana abilities unless each makes exactly one mana — there is no "which ability?" decision', () => {
    const single = { kind: 'mana' as const, cost: { tap: true }, produces: [{ amount: 1, types: ['G' as const] }] };
    const double = { kind: 'mana' as const, cost: { tap: true }, produces: [{ amount: 2, types: ['C' as const] }] };
    expect(unsupportedScriptFeatures({ abilities: [single, { ...single, produces: [{ amount: 1, types: ['C'] }] }] })).toEqual([]);
    expect(unsupportedScriptFeatures({ abilities: [single, double] })).not.toEqual([]);
  });

  it('accepts computed mana type sources (ADR-024)', () => {
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'commanderIdentity' } }] }],
      }),
    ).toEqual([]);
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'lands', controller: 'self' } }] }],
      }),
    ).toEqual([]);
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'lands', controller: 'opponents' } }] }],
      }),
    ).toEqual([]);
  });

  it('rejects a malformed computed mana type source', () => {
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'lands', controller: 'whoever' } as any }] }],
      }),
    ).not.toEqual([]);
  });
});

describe('a basic land type plus a scripted mana ability', () => {
  function setup() {
    const r = start(twoPlayerConfig(deck([[TEST_GROVE, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Grove']);
    return { s, grove: byName(s, 'Test Grove')[0]! };
  }

  it('offers one mana of either type, not one of each', () => {
    const { s, grove } = setup();
    const src = sourceFor(s, 0, grove)!;

    expect(src.mana).toHaveLength(1); // one tap, one mana
    expect(new Set(src.mana[0])).toEqual(new Set(['G', 'C']));
  });

  it('pays either pip with it, but never both at once', () => {
    const { s, grove } = setup();
    const only = [sourceFor(s, 0, grove)!];

    expect(paysCost(parseManaCost('{G}'), only)).toBe(true);
    expect(paysCost(parseManaCost('{C}'), only)).toBe(true);
    expect(paysCost(parseManaCost('{G}{C}'), only)).toBe(false);
  });
});

describe('planPayment never taps one source twice', () => {
  it('refuses a two-mana cost that a single one-mana dork would have to cover alone', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DORK, 1], [FOREST, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Dork']);
    s = nextOwnMain(s, 0);
    expect(planPayment(s, 0, parseManaCost('{G}{G}'))).toBeNull();
  });
});

describe('manaSources — commander color identity (ADR-024)', () => {
  function setup(commanders: (typeof TEST_COMMANDER)[]) {
    const r = start(
      twoPlayerConfig(deck([[TEST_COMMAND_TOWER, 1], [MOUNTAIN, 39]], commanders), mono(FOREST), { format: 'commander' }),
    );
    const s = board(r.state, 0, ['Test Command Tower']);
    return { s, tower: byName(s, 'Test Command Tower')[0]! };
  }

  it("offers one mana whose options are exactly the commander's colors", () => {
    const { s, tower } = setup([TEST_COMMANDER]);
    expect(sourceFor(s, 0, tower)!.mana).toEqual([['R', 'G']]);
  });

  it('unions color identity across partner commanders', () => {
    const { s, tower } = setup([TEST_COMMANDER, TEST_ANGEL]);
    expect(new Set(sourceFor(s, 0, tower)!.mana[0])).toEqual(new Set(['R', 'G', 'W']));
  });

  it('pays a colored pip in the identity, but not one outside it', () => {
    const { s, tower } = setup([TEST_COMMANDER]);
    const only = [sourceFor(s, 0, tower)!];
    expect(paysCost(parseManaCost('{G}'), only)).toBe(true);
    expect(paysCost(parseManaCost('{U}'), only)).toBe(false);
  });

  it('is not offered at all for a colorless commander', () => {
    const { s, tower } = setup([TEST_COMMANDER_COLORLESS]);
    expect(sourceFor(s, 0, tower)).toBeUndefined();
  });

  it('never pays generic mana for free off an empty resolved source (regression)', () => {
    const { s } = setup([TEST_COMMANDER_COLORLESS]);
    // Before the ADR-024 fix this passed: `coverable` counted the empty unit
    // toward `manaValue(cost)` without checking it had a color to offer.
    expect(planPayment(s, 0, parseManaCost('{1}'))).toBeNull();
  });
});

describe("manaSources — reads an opponent's lands, not its own (ADR-024)", () => {
  it("reads an opponent's land colors, ignoring the controller's own land of a different color", () => {
    const r = start(twoPlayerConfig(deck([[TEST_FELLWAR_STONE, 1], [MOUNTAIN, 39]]), deck([[FOREST, 1], [PLAINS, 39]])));
    let s = board(r.state, 0, ['Test Fellwar Stone', 'Mountain']);
    s = board(s, 1, ['Forest', 'Plains']);
    const stone = byName(s, 'Test Fellwar Stone')[0]!;

    expect(new Set(sourceFor(s, 0, stone)!.mana[0])).toEqual(new Set(['G', 'W']));
  });

  it('unions across multiple opponents at a table of more than two', () => {
    const decks = [
      deck([[TEST_FELLWAR_STONE, 1], [MOUNTAIN, 39]]),
      deck([[ISLAND, 1], [MOUNTAIN, 39]]),
      deck([[SWAMP, 1], [MOUNTAIN, 39]]),
    ];
    let s = start(multiplayerConfig(decks)).state;
    s = board(s, 0, ['Test Fellwar Stone']);
    s = board(s, 1, ['Island']);
    s = board(s, 2, ['Swamp']);
    const stone = byName(s, 'Test Fellwar Stone')[0]!;

    expect(new Set(sourceFor(s, 0, stone)!.mana[0])).toEqual(new Set(['U', 'B']));
  });

  it('still counts an opponent land even while it is tapped', () => {
    const r = start(twoPlayerConfig(deck([[TEST_FELLWAR_STONE, 1], [MOUNTAIN, 39]]), deck([[FOREST, 1], [PLAINS, 39]])));
    let s = board(r.state, 0, ['Test Fellwar Stone']);
    s = board(s, 1, ['Forest']);
    const forest = byName(s, 'Forest')[0]!;
    s = act(s, { type: 'manual.tap', seat: 1, objectId: forest, tapped: true }).state;
    const stone = byName(s, 'Test Fellwar Stone')[0]!;

    expect(sourceFor(s, 0, stone)!.mana).toEqual([['G']]);
  });

  it('is not offered when no opponent controls any land', () => {
    const r = start(twoPlayerConfig(deck([[TEST_FELLWAR_STONE, 1], [MOUNTAIN, 39]]), mono(TEST_BEAR)));
    const s = board(r.state, 0, ['Test Fellwar Stone']);
    const stone = byName(s, 'Test Fellwar Stone')[0]!;

    expect(sourceFor(s, 0, stone)).toBeUndefined();
  });

  it("ignores an opponent's own Fellwar-Stone-shaped source — it reads lands, not other mana sources", () => {
    const r = start(twoPlayerConfig(deck([[TEST_FELLWAR_STONE, 1], [MOUNTAIN, 39]]), deck([[TEST_FELLWAR_STONE, 1], [MOUNTAIN, 39]])));
    let s = board(r.state, 0, ['Test Fellwar Stone']);
    s = board(s, 1, ['Test Fellwar Stone']);
    const stone = byName(s, 'Test Fellwar Stone')[0]!;

    expect(sourceFor(s, 0, stone)).toBeUndefined();
  });
});

describe("manaSources — Reflecting Pool reads its controller's own lands (ADR-024)", () => {
  it("reads the controller's own other land, ignoring an opponent's land of a different color", () => {
    const r = start(twoPlayerConfig(deck([[TEST_REFLECTING_POOL, 1], [FOREST, 1], [MOUNTAIN, 38]]), deck([[PLAINS, 1], [MOUNTAIN, 39]])));
    let s = board(r.state, 0, ['Test Reflecting Pool', 'Forest']);
    s = board(s, 1, ['Plains']);
    const pool = byName(s, 'Test Reflecting Pool')[0]!;

    expect(sourceFor(s, 0, pool)!.mana).toEqual([['G']]);
  });

  it('does not loop when two copies share a board — each reads the Forest, never each other', () => {
    const r = start(twoPlayerConfig(deck([[TEST_REFLECTING_POOL, 2], [FOREST, 1], [MOUNTAIN, 37]]), mono(TEST_BEAR)));
    const s = board(r.state, 0, ['Test Reflecting Pool', 'Test Reflecting Pool', 'Forest']);
    const [p1, p2] = byName(s, 'Test Reflecting Pool');

    expect(sourceFor(s, 0, p1!)!.mana).toEqual([['G']]);
    expect(sourceFor(s, 0, p2!)!.mana).toEqual([['G']]);
  });

  it('is not offered when it is the controller only land', () => {
    const r = start(twoPlayerConfig(deck([[TEST_REFLECTING_POOL, 1], [MOUNTAIN, 39]]), mono(TEST_BEAR)));
    const s = board(r.state, 0, ['Test Reflecting Pool']);
    const pool = byName(s, 'Test Reflecting Pool')[0]!;

    expect(sourceFor(s, 0, pool)).toBeUndefined();
  });
});
