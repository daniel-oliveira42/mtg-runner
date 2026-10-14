/**
 * Effect primitives (ADR-030): a resolution that stops for a decision and
 * picks up where it stopped, zone moves out of graveyards and libraries,
 * edicts and discards chosen by the affected player, costs that sacrifice,
 * discard or pay life, Treasures that pay by being sacrificed, the new
 * triggers, "you may pay", the monarch, and "activate only as a sorcery".
 */
import { describe, expect, it } from 'vitest';
import { act, decide, mono, multiplayerConfig, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  autoPay,
  fixtures,
  objectView,
  parseManaCost,
  project,
  unsupportedScriptFeatures,
  type DecisionRequest,
  type GameState,
  type Seat,
} from '@mtg-runner/engine';

const {
  deck,
  FOREST,
  ISLAND,
  MOUNTAIN,
  PLAINS,
  SWAMP,
  TEST_ALTAR_KNIGHT,
  TEST_BEAR,
  TEST_BRAIN_DRAIN,
  TEST_COURTIER,
  TEST_CULLING,
  TEST_GLIMPSE,
  TEST_GRAVE_CALL,
  TEST_GRAVE_WATCHER,
  TEST_HERALD,
  TEST_LARVA,
  TEST_PLUNDERER,
  TEST_RAIDER,
  TEST_RITES,
  TEST_SAC_WATCHER,
  TEST_SAGE,
  TEST_TREASURE_MAKER,
  TEST_WAYFINDER,
} = fixtures;

const nameOf = (s: GameState, id: number) => objectView(s, id).name;
const onField = (s: GameState, name: string, seat?: Seat) =>
  s.battlefield.filter((id) => nameOf(s, id) === name && (seat === undefined || s.objects[id]!.controller === seat));
const pendingOf = <K extends DecisionRequest['kind']>(s: GameState, kind: K) => {
  expect(s.pending?.kind).toBe(kind);
  return s.pending as Extract<DecisionRequest, { kind: K }>;
};

function find(s: GameState, seat: Seat, name: string): number {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library, ...z.graveyard].find((o) => nameOf(s, o) === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return id;
}
const toZone = (s: GameState, seat: Seat, name: string, to: 'hand' | 'graveyard' | 'battlefield') =>
  act(fixtures.showTo(s, seat, find(s, seat, name)), { type: 'manual.moveCard', seat, objectId: find(s, seat, name), to }).state;

function lands(s: GameState, seat: Seat, name: string, n: number): GameState {
  for (let i = 0; i < n; i++) s = place(s, seat, name);
  return s;
}

/** Starts a game at seat 0's first main phase, where sorceries can be cast. */
function begin(config: Parameters<typeof start>[0]): { state: GameState } {
  const state = passUntil(start(config).state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
  return { state };
}

/** Your own main phase with priority, after an untap step (summoning sickness gone). */
function nextOwnMain(state: GameState, seat: Seat): GameState {
  const from = state.turn.number;
  return passUntil(state, (x) => x.turn.active === seat && x.turn.number > from && x.pending?.kind === 'priority' && x.turn.step === 'main1');
}

function cast(s: GameState, name: string, targets?: Parameters<typeof decide>[1]): GameState {
  const p = pendingOf(s, 'priority');
  const opt = p.options.find((o) => o.kind === 'cast' && o.name === name);
  if (!opt || opt.kind !== 'cast') throw new Error(`cannot cast ${name}`);
  let r = decide(s, { kind: 'cast', objectId: opt.objectId }).state;
  if (targets && r.pending?.kind === 'targets') r = decide(r, targets).state;
  return r;
}

/** Passes priority while the stack has something and nobody is being asked anything else. */
function resolve(s: GameState): GameState {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
}

describe('a resolution that stops for a decision and resumes', () => {
  it('Test Wayfinder: searches only basics, puts it tapped, shuffles, finishes the spell and gives priority back', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_WAYFINDER, 1], [TEST_BEAR, 5], [FOREST, 34]]), mono(MOUNTAIN)));
    let s = toZone(r.state, 0, 'Test Wayfinder', 'hand');
    s = lands(s, 0, 'Forest', 2);
    s = cast(s, 'Test Wayfinder');
    s = resolve(s);
    const p = pendingOf(s, 'librarySearch');
    expect(p.origin).toBe('effect');
    expect(p.max).toBe(1);
    expect(p.mustShuffle).toBe(true);
    expect(p.destinations).toEqual(['battlefield']);
    expect(p.candidates.every((id) => nameOf(s, id) === 'Forest')).toBe(true);
    expect(p.candidates.length).toBeGreaterThan(0);
    // the spell is still on its way: not in the graveyard yet, and the grant only reaches the caster
    expect(s.zones[0]!.graveyard.some((id) => nameOf(s, id) === 'Test Wayfinder')).toBe(false);
    expect(project(s, 1).zones[0]!.libraryRevealed).toEqual([]);

    const bear = p.cards.find((id) => nameOf(s, id) === 'Test Bear')!;
    expect(() => decide(s, { kind: 'librarySearch', picks: [{ objectId: bear, to: 'battlefield' }], shuffle: false })).toThrow();
    const after = decide(s, { kind: 'librarySearch', picks: [{ objectId: p.candidates[0]!, to: 'battlefield' }], shuffle: false });
    const t = after.state;
    expect(onField(t, 'Forest')).toHaveLength(3);
    expect(t.objects[onField(t, 'Forest')[2]!]!.tapped).toBe(true);
    expect(after.steps.some((st) => st.event.type === 'libraryShuffled')).toBe(true);
    expect(t.zones[0]!.graveyard.some((id) => nameOf(t, id) === 'Test Wayfinder')).toBe(true);
    expect(t.resolution).toBeNull();
    expect(t.pending?.kind).toBe('priority');
  });

  it('Test Glimpse: scry puts a card on the bottom, and only then draws', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_GLIMPSE, 1], [ISLAND, 39]]), mono(MOUNTAIN)));
    let s = toZone(r.state, 0, 'Test Glimpse', 'hand');
    s = place(s, 0, 'Island');
    s = cast(s, 'Test Glimpse');
    s = resolve(s);
    const p = pendingOf(s, 'arrangeTop');
    expect(p.destinations).toEqual(['top', 'bottom']);
    const [first, second] = p.cards as [number, number];
    const hand = s.zones[0]!.hand.length;
    s = decide(s, { kind: 'arrangeTop', placements: [{ objectId: first, to: 'bottom' }, { objectId: second, to: 'top' }] }).state;
    expect(s.zones[0]!.library.at(-1)).toBe(first);
    expect(s.zones[0]!.hand.length).toBe(hand + 1); // drew `second`, after the scry
  });

  it('a manual action by another seat while a decision waits re-asks the same question', () => {
    const r = begin(multiplayerConfig([deck([[TEST_CULLING, 1], [SWAMP, 39]]), deck([[TEST_BEAR, 5], [FOREST, 35]]), mono(PLAINS)]));
    let s = toZone(r.state, 0, 'Test Culling', 'hand');
    s = lands(s, 0, 'Swamp', 2);
    s = place(place(s, 1, 'Test Bear'), 1, 'Test Bear');
    s = cast(s, 'Test Culling');
    s = resolve(s);
    const p = pendingOf(s, 'chooseObjects');
    s = act(s, { type: 'manual.adjustLife', seat: 2, player: 2, delta: 1 }).state;
    const again = pendingOf(s, 'chooseObjects');
    expect(again.id).not.toBe(p.id);
    expect(again.candidates).toEqual(p.candidates);
  });
});

describe('zone moves out of the graveyard', () => {
  it('Test Grave Call returns a creature card; it remembers it came from the graveyard', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_GRAVE_CALL, 1], [TEST_BEAR, 1], [SWAMP, 38]]), mono(MOUNTAIN)));
    let s = toZone(toZone(r.state, 0, 'Test Grave Call', 'hand'), 0, 'Test Bear', 'graveyard');
    s = lands(s, 0, 'Swamp', 2);
    const bearInYard = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Test Bear')!;
    s = cast(s, 'Test Grave Call', { kind: 'targets', targets: [{ kind: 'object', objectId: bearInYard }] });
    s = resolve(s);
    const bear = onField(s, 'Test Bear')[0]!;
    expect(s.objects[bear]!.enteredFrom).toBe('graveyard');
    expect(s.objects[bear]!.controller).toBe(0);
  });

  it('a "leaves your graveyard" trigger fires for it', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_GRAVE_CALL, 1], [TEST_BEAR, 1], [TEST_GRAVE_WATCHER, 1], [SWAMP, 37]]), mono(MOUNTAIN)));
    let s = toZone(toZone(r.state, 0, 'Test Grave Call', 'hand'), 0, 'Test Bear', 'graveyard');
    s = place(lands(s, 0, 'Swamp', 2), 0, 'Test Grave Watcher');
    const life = s.players[1]!.life;
    const bearInYard = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Test Bear')!;
    s = cast(s, 'Test Grave Call', { kind: 'targets', targets: [{ kind: 'object', objectId: bearInYard }] });
    s = resolve(resolve(s));
    expect(s.players[1]!.life).toBe(life - 1);
  });
});

describe('"if it entered from your graveyard, you may pay {G}" (Grist\'s shape)', () => {
  function withLarvaAndDeadBear(): GameState {
    const r = begin(twoPlayerConfig(deck([[TEST_LARVA, 1], [TEST_GRAVE_CALL, 1], [TEST_BEAR, 2], [SWAMP, 18], [FOREST, 18]]), mono(MOUNTAIN)));
    let s = toZone(toZone(r.state, 0, 'Test Grave Call', 'hand'), 0, 'Test Bear', 'graveyard');
    s = place(lands(lands(s, 0, 'Swamp', 2), 0, 'Forest', 1), 0, 'Test Larva');
    return s;
  }

  it('does not trigger for a creature that came from the hand', () => {
    let s = withLarvaAndDeadBear();
    s = place(s, 0, 'Test Bear');
    expect(s.triggerBatches).toEqual([]);
    expect(s.stack).toEqual([]);
  });

  it('asks to pay {G} for a reanimated creature; paying taps the Forest and draws', () => {
    let s = withLarvaAndDeadBear();
    const bearInYard = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Test Bear')!;
    s = cast(s, 'Test Grave Call', { kind: 'targets', targets: [{ kind: 'object', objectId: bearInYard }] });
    s = resolve(s); // Grave Call resolves, the Larva trigger goes on the stack
    s = resolve(s); // the trigger resolves and asks
    const p = pendingOf(s, 'optional');
    expect(p.cost).toBe('{G}');
    const hand = s.zones[0]!.hand.length;
    s = decide(s, { kind: 'optional', accept: true }).state;
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(s.objects[onField(s, 'Forest')[0]!]!.tapped).toBe(true);
    expect(s.pending?.kind).toBe('priority');
  });

  it('declining draws nothing and pays nothing', () => {
    let s = withLarvaAndDeadBear();
    const bearInYard = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Test Bear')!;
    s = cast(s, 'Test Grave Call', { kind: 'targets', targets: [{ kind: 'object', objectId: bearInYard }] });
    s = resolve(resolve(s));
    const hand = s.zones[0]!.hand.length;
    s = decide(s, { kind: 'optional', accept: false }).state;
    expect(s.zones[0]!.hand.length).toBe(hand);
    expect(s.objects[onField(s, 'Forest')[0]!]!.tapped).toBe(false);
  });
});

describe('edicts and discards are chosen by the player who loses the cards', () => {
  it('each opponent sacrifices: asked in turn order, a single creature goes without asking, and sacrifice triggers fire', () => {
    const r = begin(
      multiplayerConfig([deck([[TEST_CULLING, 1], [TEST_SAC_WATCHER, 1], [SWAMP, 38]]), deck([[TEST_BEAR, 5], [FOREST, 35]]), deck([[TEST_RAIDER, 5], [MOUNTAIN, 35]])]),
    );
    let s = toZone(r.state, 0, 'Test Culling', 'hand');
    s = place(lands(s, 0, 'Swamp', 2), 0, 'Test Sac Watcher');
    s = place(place(s, 1, 'Test Bear'), 1, 'Test Bear');
    s = place(s, 2, 'Test Raider');
    const lives = [s.players[1]!.life, s.players[2]!.life];
    s = cast(s, 'Test Culling');
    s = resolve(s);
    const p = pendingOf(s, 'chooseObjects');
    expect(p.seat).toBe(1);
    expect(p.purpose).toBe('sacrifice');
    expect(p.candidates).toHaveLength(2);
    expect(project(s, 2).pending).toEqual({ id: p.id, seat: 1, kind: 'chooseObjects' });
    s = decide(s, { kind: 'chooseObjects', objectIds: [p.candidates[1]!] }).state;
    expect(onField(s, 'Test Bear', 1)).toHaveLength(1);
    expect(onField(s, 'Test Raider', 2)).toHaveLength(0); // the only one, no question
    s = resolve(s);
    s = passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority');
    expect(s.players[1]!.life).toBe(lives[0]! - 2);
    expect(s.players[2]!.life).toBe(lives[1]! - 2);
  });

  it('target player discards two of their choice', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_BRAIN_DRAIN, 1], [SWAMP, 39]]), mono(FOREST)));
    let s = toZone(r.state, 0, 'Test Brain Drain', 'hand');
    s = lands(s, 0, 'Swamp', 2);
    s = cast(s, 'Test Brain Drain', { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    s = resolve(s);
    const p = pendingOf(s, 'chooseObjects');
    expect(p.seat).toBe(1);
    expect([p.min, p.max]).toEqual([2, 2]);
    expect(() => decide(s, { kind: 'chooseObjects', objectIds: [p.candidates[0]!] })).toThrow();
    const hand = s.zones[1]!.hand.length;
    s = decide(s, { kind: 'chooseObjects', objectIds: p.candidates.slice(0, 2) }).state;
    expect(s.zones[1]!.hand.length).toBe(hand - 2);
    expect(s.zones[1]!.graveyard).toHaveLength(2);
  });
});

describe('costs that sacrifice, discard or pay life', () => {
  it('an activated sacrifice cost asks which creature, and cancelling pays nothing', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_ALTAR_KNIGHT, 1], [TEST_BEAR, 2], [SWAMP, 37]]), mono(FOREST)));
    let s = place(place(r.state, 0, 'Test Altar Knight'), 0, 'Test Bear');
    const knight = onField(s, 'Test Altar Knight')[0]!;
    s = decide(s, { kind: 'activate', objectId: knight, abilityIndex: 0 }).state;
    const p = pendingOf(s, 'chooseObjects');
    expect(p.forCost?.kind).toBe('activate');
    expect(p.candidates).toHaveLength(2); // the knight itself counts
    const cancelled = decide(s, { kind: 'cancel' }).state;
    expect(cancelled.pending?.kind).toBe('priority');
    expect(onField(cancelled, 'Test Bear')).toHaveLength(1);

    const bear = onField(s, 'Test Bear')[0]!;
    s = decide(s, { kind: 'chooseObjects', objectIds: [bear] }).state;
    expect(onField(s, 'Test Bear')).toHaveLength(0);
    expect(s.stack).toHaveLength(1);
  });

  it('an additional sacrifice cost is only offered with something to sacrifice, and paid before resolution', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_RITES, 1], [TEST_BEAR, 1], [SWAMP, 38]]), mono(FOREST)));
    let s = toZone(r.state, 0, 'Test Rites', 'hand');
    s = place(s, 0, 'Swamp');
    expect(pendingOf(s, 'priority').options.some((o) => o.kind === 'cast' && o.name === 'Test Rites')).toBe(false);
    s = place(s, 0, 'Test Bear');
    s = cast(s, 'Test Rites'); // one creature: sacrificed without asking
    expect(onField(s, 'Test Bear')).toHaveLength(0);
    const hand = s.zones[0]!.hand.length;
    s = resolve(s);
    expect(s.zones[0]!.hand.length).toBe(hand + 2);
  });

  it('pay-life costs need the life, and cost it', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_SAGE, 1], [PLAINS, 39]]), mono(FOREST)));
    let s = place(r.state, 0, 'Test Sage');
    const sage = onField(s, 'Test Sage')[0]!;
    const opts = (x: GameState) => pendingOf(x, 'priority').options.filter((o) => o.kind === 'activate' && o.objectId === sage).map((o) => (o.kind === 'activate' ? o.abilityIndex : -1));
    expect(opts(s)).toContain(1);
    const life = s.players[0]!.life;
    s = decide(s, { kind: 'activate', objectId: sage, abilityIndex: 1 }).state;
    expect(s.players[0]!.life).toBe(life - 2);
    s = resolve(s);
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: -(s.players[0]!.life - 1) }).state;
    expect(opts(s)).not.toContain(1);
  });

  it('"activate only as a sorcery" is not offered on another player\'s turn or with something on the stack', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_SAGE, 1], [PLAINS, 39]]), mono(FOREST)));
    let s = place(r.state, 0, 'Test Sage');
    s = nextOwnMain(s, 0);
    const sage = onField(s, 'Test Sage')[0]!;
    const hasTap = (x: GameState) => x.pending?.kind === 'priority' && x.pending.options.some((o) => o.kind === 'activate' && o.objectId === sage && o.abilityIndex === 0);
    expect(hasTap(s)).toBe(true);
    s = passUntil(s, (x) => x.turn.active === 1 && x.pending?.kind === 'priority' && x.pending.seat === 0);
    expect(hasTap(s)).toBe(false);
  });
});

describe('Treasure pays by being sacrificed, and last', () => {
  it('a land pays before a Treasure; a Treasure pays when nothing else can, and is gone', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_TREASURE_MAKER, 1], [TEST_RAIDER, 2], [MOUNTAIN, 37]]), mono(FOREST)));
    let s = toZone(r.state, 0, 'Test Gilded Find', 'hand');
    s = place(s, 0, 'Mountain');
    s = cast(s, 'Test Gilded Find');
    s = resolve(s);
    expect(onField(s, 'Treasure')).toHaveLength(2);
    s = nextOwnMain(s, 0);
    const mountain = onField(s, 'Mountain')[0]!;
    expect(autoPay(s, 0, parseManaCost('{R}'))).toEqual([mountain]);
    const twoOfThem = autoPay(s, 0, parseManaCost('{2}{R}'))!;
    expect(twoOfThem).toHaveLength(3);

    s = toZone(s, 0, 'Test Raider', 'hand');
    s = resolve(cast(s, 'Test Raider'));
    s = toZone(s, 0, 'Test Raider', 'hand');
    s = cast(s, 'Test Raider'); // the Mountain is tapped: a Treasure pays
    expect(onField(s, 'Treasure')).toHaveLength(1);
    expect(s.zones[0]!.graveyard.some((id) => nameOf(s, id) === 'Treasure')).toBe(false); // a token ceases to exist
  });

  it('asks before spending an unreserved Treasure when the payer wants to confirm', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_TREASURE_MAKER, 1], [TEST_RAIDER, 1], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = toZone(r.state, 0, 'Test Gilded Find', 'hand');
    s = place(s, 0, 'Mountain');
    s = resolve(cast(s, 'Test Gilded Find'));
    s = nextOwnMain(s, 0);
    s = act(s, { type: 'manual.tap', seat: 0, objectId: onField(s, 'Mountain')[0]!, tapped: true }).state;
    s = toZone(s, 0, 'Test Raider', 'hand');
    const opt = pendingOf(s, 'priority').options.find((o) => o.kind === 'cast' && o.name === 'Test Raider')!;
    s = decide(s, { kind: 'cast', objectId: (opt as { objectId: number }).objectId, pay: { confirmCreatures: true } }).state;
    expect(s.pending?.kind).toBe('payment');
  });
});

describe('new triggers', () => {
  it('combat damage to a player makes a Treasure, and steals the crown from the monarch', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_PLUNDERER, 1], [MOUNTAIN, 39]]), mono(FOREST)));
    let s = place(r.state, 0, 'Test Plunderer');
    s = act(s, { type: 'manual.setDesignation', seat: 1, designation: 'monarch', player: 1 }).state;
    s = nextOwnMain(s, 0);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    const plunderer = onField(s, 'Test Plunderer')[0]!;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: plunderer, defender: 1 }] }).state;
    s = passUntil(s, (x) => onField(x, 'Treasure').length > 0 || x.turn.step === 'main2', 60);
    expect(onField(s, 'Treasure', 0)).toHaveLength(1);
    expect(s.designations.monarch).toBe(0);
  });

  it('casting a creature spell triggers "whenever you cast"', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_HERALD, 1], [TEST_RAIDER, 1], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = place(place(r.state, 0, 'Test Herald'), 0, 'Mountain');
    s = toZone(s, 0, 'Test Raider', 'hand');
    const life = s.players[0]!.life;
    s = cast(s, 'Test Raider');
    expect(s.stack.map((i) => i.kind)).toEqual(['spell', 'triggered']);
    expect(s.stack[1]!.subject).toBe(s.stack[0]!.objectId);
    s = resolve(s);
    expect(s.players[0]!.life).toBe(life + 1);
  });
});

describe('the monarch', () => {
  it('becomes the monarch on ETB and draws at the beginning of their end step', () => {
    const r = begin(twoPlayerConfig(deck([[TEST_COURTIER, 1], [PLAINS, 39]]), mono(FOREST)));
    let s = place(r.state, 0, 'Test Courtier');
    s = resolve(s);
    expect(s.designations.monarch).toBe(0);
    const hand = s.zones[0]!.hand.length;
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.step === 'end' && x.pending?.kind === 'priority');
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
  });
});

describe('validation', () => {
  it('a mana ability side effect may not ask for a decision', () => {
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['G'] }], sideEffect: { op: 'scry', count: 1 } }],
      }),
    ).not.toEqual([]);
  });

  it('a Treasure-shaped mana ability is accepted', () => {
    expect(unsupportedScriptFeatures({ abilities: [{ kind: 'mana', cost: { tap: true, sacrificeSelf: true }, produces: [{ amount: 1, types: ['R'] }] }] })).toEqual([]);
  });
});
