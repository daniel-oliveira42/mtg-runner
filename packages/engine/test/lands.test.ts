/**
 * The lands of a real Commander deck (ADR-028): enters tapped with and without
 * a way out, mana abilities with a side effect (painlands), a generic mana
 * debt (filter lands), an activation restriction (tainted lands), no maximum
 * hand size, and a static that adds a land type.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, mono, multiplayerConfig, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  autoPay,
  fixtures,
  isFullDecision,
  objectView,
  parseManaCost,
  project,
  unsupportedScriptFeatures,
  type DecisionRequest,
  type FaceScript,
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
  TEST_BATTLELAND,
  TEST_BEAR,
  TEST_CHECKLAND,
  TEST_CROWD_LAND,
  TEST_FILTER_LAND,
  TEST_PAINLAND,
  TEST_RAIDER,
  TEST_SHOCKLAND,
  TEST_SLOWLAND,
  TEST_SNARL,
  TEST_SWAMPIFIER,
  TEST_TAINTED_LAND,
  TEST_TOWER,
} = fixtures;

const byName = (state: GameState, name: string) => state.battlefield.filter((id) => objectView(state, id).name === name);
const one = (state: GameState, name: string) => byName(state, name)[0]!;
const sourceOf = (state: GameState, seat: Seat, objectId: number) => project(state, seat).players[seat]!.manaSources.find((s) => s.objectId === objectId);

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
  const id = z.library.find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not in library of seat ${seat}`);
  return act(fixtures.showTo(state, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
}

function castByName(state: GameState, seat: Seat, name: string): GameState {
  const p = state.pending as Extract<DecisionRequest, { kind: 'priority' }>;
  const opt = p.options.find((o) => o.kind === 'cast' && o.name === name);
  if (!opt || opt.kind !== 'cast') throw new Error(`cannot cast ${name}`);
  return decide(state, { kind: 'cast', objectId: opt.objectId }).state;
}

describe('unsupportedScriptFeatures — what ADR-028 accepts and still refuses', () => {
  it('accepts every land fixture', () => {
    for (const def of [TEST_PAINLAND, TEST_CHECKLAND, TEST_BATTLELAND, TEST_SLOWLAND, TEST_CROWD_LAND, TEST_SHOCKLAND, TEST_SNARL, TEST_FILTER_LAND, TEST_TAINTED_LAND, TEST_TOWER, TEST_SWAMPIFIER]) {
      expect(unsupportedScriptFeatures(def.faces[0]!.script!), def.name).toEqual([]);
    }
  });

  it('refuses a colored mana cost on a mana ability — only a generic debt is paid out of the same pool', () => {
    const script: FaceScript = { abilities: [{ kind: 'mana', cost: { tap: true, mana: '{R}' }, produces: [{ amount: 2, types: ['G'] }] }] };
    expect(unsupportedScriptFeatures(script)).not.toEqual([]);
  });

  it('refuses a mana ability that costs as much as it makes', () => {
    const script: FaceScript = { abilities: [{ kind: 'mana', cost: { tap: true, mana: '{1}' }, produces: [{ amount: 1, types: ['G'] }] }] };
    expect(unsupportedScriptFeatures(script)).not.toEqual([]);
  });

  it('refuses two mana abilities with side effects, and a side effect with a target', () => {
    const pain = { op: 'dealDamage', amount: 1, to: 'controller' } as const;
    expect(
      unsupportedScriptFeatures({
        abilities: [
          { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['R'] }], sideEffect: pain },
          { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W'] }], sideEffect: pain },
        ],
      }),
    ).not.toEqual([]);
    expect(
      unsupportedScriptFeatures({
        abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['R'] }], sideEffect: { op: 'dealDamage', amount: 1, to: { target: 0 } } }],
      }),
    ).not.toEqual([]);
  });
});

describe('entersTapped — decided against the battlefield before the land arrives', () => {
  it('a checkland enters tapped with nothing to check, untapped next to a Mountain', () => {
    const r = start(twoPlayerConfig(deck([[TEST_CHECKLAND, 2], [MOUNTAIN, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Ridge Keep']);
    expect(s.objects[one(s, 'Test Ridge Keep')]!.tapped).toBe(true);

    s = board(s, 0, ['Mountain', 'Test Ridge Keep']);
    const keeps = byName(s, 'Test Ridge Keep');
    expect(s.objects[keeps[1]!]!.tapped).toBe(false);
  });

  it('counts only lands the ENTERING player controls', () => {
    const r = start(twoPlayerConfig(deck([[TEST_CHECKLAND, 1], [FOREST, 39]]), mono(MOUNTAIN)));
    let s = board(r.state, 1, ['Mountain']);
    s = board(s, 0, ['Test Ridge Keep']);
    expect(s.objects[one(s, 'Test Ridge Keep')]!.tapped).toBe(true);
  });

  it('a battleland reads the Basic supertype, not just a basic land type', () => {
    const r = start(twoPlayerConfig(deck([[TEST_BATTLELAND, 3], [FOREST, 37]]), mono(MOUNTAIN)));
    // two battlelands have Mountain/Forest types but are not Basic
    const s = board(r.state, 0, ['Test Cinder Meadow', 'Test Cinder Meadow', 'Test Cinder Meadow']);
    for (const id of byName(s, 'Test Cinder Meadow')) expect(s.objects[id]!.tapped).toBe(true);

    const r2 = start(twoPlayerConfig(deck([[TEST_BATTLELAND, 1], [FOREST, 39]]), mono(MOUNTAIN)));
    let t = board(r2.state, 0, ['Forest', 'Forest', 'Test Cinder Meadow']);
    expect(t.objects[one(t, 'Test Cinder Meadow')]!.tapped).toBe(false);
    // and it taps for both of its types without any mana ability of its own
    t = nextOwnMain(t, 0);
    expect(sourceOf(t, 0, one(t, 'Test Cinder Meadow'))!.mana).toEqual([['R', 'G']]);
  });

  it('a slowland never counts itself among "other lands"', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SLOWLAND, 2], [SWAMP, 38]]), mono(FOREST)));
    let s = board(r.state, 0, ['Swamp', 'Test Dusk Glade']);
    expect(s.objects[one(s, 'Test Dusk Glade')]!.tapped).toBe(true);
    s = board(s, 0, ['Test Dusk Glade']);
    expect(s.objects[byName(s, 'Test Dusk Glade')[1]!]!.tapped).toBe(false);
  });

  it('"two or more opponents" is tapped in a duel and untapped at a table of three', () => {
    const duel = start(twoPlayerConfig(deck([[TEST_CROWD_LAND, 1], [SWAMP, 39]]), mono(FOREST)));
    const d = board(duel.state, 0, ['Test Crowded Stadium']);
    expect(d.objects[one(d, 'Test Crowded Stadium')]!.tapped).toBe(true);

    const table = start(multiplayerConfig([deck([[TEST_CROWD_LAND, 1], [SWAMP, 39]]), mono(FOREST), mono(ISLAND)]));
    const t = board(table.state, 0, ['Test Crowded Stadium']);
    expect(t.objects[one(t, 'Test Crowded Stadium')]!.tapped).toBe(false);
  });
});

describe('enterUntapped — shock lands and snarls ask before anyone gets priority', () => {
  it('asks to pay 2 life; paying untaps it and costs the life', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SHOCKLAND, 1], [ISLAND, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Steam Gate']);
    const gate = one(s, 'Test Steam Gate');
    expect(s.objects[gate]!.tapped).toBe(true);
    const p = s.pending as Extract<DecisionRequest, { kind: 'enterUntapped' }>;
    expect(p.kind).toBe('enterUntapped');
    expect(p.payLife).toBe(2);
    expect(p.reveal).toBeUndefined();

    const life = s.players[0]!.life;
    const after = decide(s, { kind: 'enterUntapped', with: 'payLife' }).state;
    expect(after.objects[gate]!.tapped).toBe(false);
    expect(after.players[0]!.life).toBe(life - 2);
    expect(after.pending?.kind).toBe('priority');
  });

  it('declining leaves it tapped and the life untouched', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SHOCKLAND, 1], [ISLAND, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Steam Gate']);
    const after = decide(s, { kind: 'enterUntapped', with: 'decline' }).state;
    expect(after.objects[one(after, 'Test Steam Gate')]!.tapped).toBe(true);
    expect(after.players[0]!.life).toBe(s.players[0]!.life);
  });

  it('never offers life the player does not have', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SHOCKLAND, 1], [ISLAND, 39]]), mono(FOREST)));
    let s = act(r.state, { type: 'manual.adjustLife', seat: 0, player: 0, delta: -19 }).state;
    s = board(s, 0, ['Test Steam Gate']);
    expect(s.pending?.kind).toBe('priority');
    expect(s.objects[one(s, 'Test Steam Gate')]!.tapped).toBe(true);
  });

  it('a snarl offers exactly the matching cards in hand; revealing untaps and shows it to the table', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SNARL, 1], [MOUNTAIN, 1], [PLAINS, 38]]), mono(FOREST)));
    let s = toHand(r.state, 0, 'Mountain');
    s = board(s, 0, ['Test Bramble Snarl']);
    const p = s.pending as Extract<DecisionRequest, { kind: 'enterUntapped' }>;
    expect(p.kind).toBe('enterUntapped');
    const mountains = s.zones[0]!.hand.filter((id) => objectView(s, id).name === 'Mountain');
    expect(p.reveal).toEqual(mountains);
    expect(p.payLife).toBeUndefined();

    expect(() => decide(s, { kind: 'enterUntapped', with: { reveal: s.zones[0]!.hand.find((id) => !mountains.includes(id))! } })).toThrow();
    const after = decide(s, { kind: 'enterUntapped', with: { reveal: mountains[0]! } }).state;
    expect(after.objects[one(after, 'Test Bramble Snarl')]!.tapped).toBe(false);
    const theirView = project(after, 1).zones[0]!.hand;
    expect(theirView.some((c) => !('hidden' in c) && c.objectId === mountains[0])).toBe(true);
  });

  it('a snarl with nothing to reveal just enters tapped, no question asked', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SNARL, 1], [PLAINS, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Bramble Snarl']);
    expect(s.pending?.kind).toBe('priority');
    expect(s.objects[one(s, 'Test Bramble Snarl')]!.tapped).toBe(true);
  });

  it('the choice is only visible in full to the player making it — and reads as a full decision to them', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SNARL, 1], [MOUNTAIN, 1], [PLAINS, 38]]), mono(FOREST)));
    let s = toHand(r.state, 0, 'Mountain');
    s = board(s, 0, ['Test Bramble Snarl']);
    expect(project(s, 1).pending).toEqual({ id: s.pending!.id, seat: 0, kind: 'enterUntapped' });
    // clients and the table only answer what isFullDecision accepts — a new kind it misread would hang the game
    expect(isFullDecision(project(s, 0).pending)).toBe(true);
    expect(isFullDecision(project(s, 1).pending)).toBe(false);
  });
});

describe('painlands — the damage only when the colored mana was needed', () => {
  it('pays a generic cost through {C} and deals no damage', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PAINLAND, 1], [FOREST, 1], [TEST_BEAR, 1], [PLAINS, 37]]), mono(FOREST)));
    let s = toHand(r.state, 0, 'Test Bear');
    s = board(s, 0, ['Test Scorched Flats', 'Forest']);
    s = nextOwnMain(s, 0);
    const life = s.players[0]!.life;
    s = castByName(s, 0, 'Test Bear');
    expect(s.players[0]!.life).toBe(life);
    expect(s.objects[one(s, 'Test Scorched Flats')]!.tapped).toBe(true);
  });

  it('pays a red pip through the painful ability and deals 1 damage to its controller', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PAINLAND, 1], [TEST_RAIDER, 1], [FOREST, 38]]), mono(FOREST)));
    let s = toHand(r.state, 0, 'Test Raider');
    s = board(s, 0, ['Test Scorched Flats']);
    s = nextOwnMain(s, 0);
    const life = s.players[0]!.life;
    s = castByName(s, 0, 'Test Raider');
    expect(s.players[0]!.life).toBe(life - 1);
  });

  it('reports every option on one source, and flags it as having a drawback', () => {
    const r = start(twoPlayerConfig(deck([[TEST_PAINLAND, 1], [FOREST, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Scorched Flats']);
    const src = sourceOf(s, 0, one(s, 'Test Scorched Flats'))!;
    expect(src.mana).toEqual([['C', 'R', 'W']]);
    expect(src.drawback).toEqual({ free: [['C']] });
  });
});

describe('filter lands — a generic debt paid out of the same payment', () => {
  it('cannot pay anything on its own: its {1} needs mana from somewhere else', () => {
    const r = start(twoPlayerConfig(deck([[TEST_FILTER_LAND, 1], [FOREST, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Mossy Vale']);
    expect(autoPay(s, 0, parseManaCost('{G}'))).toBeNull();
  });

  it('turns one Forest into {R}{G}: a two-land payment for a red-and-green cost', () => {
    const r = start(twoPlayerConfig(deck([[TEST_FILTER_LAND, 1], [FOREST, 39]]), mono(FOREST)));
    const s = board(r.state, 0, ['Test Mossy Vale', 'Forest']);
    const plan = autoPay(s, 0, parseManaCost('{R}{G}'));
    expect(new Set(plan)).toEqual(new Set([one(s, 'Test Mossy Vale'), one(s, 'Forest')]));
    // but {R}{G}{G} would need a third mana: the Forest's is spent on the debt
    expect(autoPay(s, 0, parseManaCost('{R}{G}{G}'))).toBeNull();
  });
});

describe('tainted lands — "Activate only if you control a Swamp"', () => {
  it('only makes {C} until a Swamp arrives', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TAINTED_LAND, 1], [SWAMP, 39]]), mono(FOREST)));
    let s = board(r.state, 0, ['Test Tainted Copse']);
    const copse = one(s, 'Test Tainted Copse');
    expect(sourceOf(s, 0, copse)!.mana).toEqual([['C']]);
    s = board(s, 0, ['Swamp']);
    expect(sourceOf(s, 0, copse)!.mana).toEqual([['C', 'B', 'G']]);
  });
});

describe('static subtypes — "Each land is a Swamp in addition to its other land types"', () => {
  it('lets every land on the table tap for {B}, opponents included', () => {
    const r = start(twoPlayerConfig(deck([[TEST_SWAMPIFIER, 1], [FOREST, 39]]), mono(MOUNTAIN)));
    let s = board(r.state, 0, ['Test Tomb of Mire']);
    s = board(s, 1, ['Mountain']);
    expect(sourceOf(s, 0, one(s, 'Test Tomb of Mire'))!.mana).toEqual([['B']]);
    expect(sourceOf(s, 1, one(s, 'Mountain'))!.mana).toEqual([['R', 'B']]);
  });
});

describe('noMaxHandSize', () => {
  it('skips the cleanup discard for the seat that controls it', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TOWER, 1], [FOREST, 39]]), mono(MOUNTAIN)));
    let s = board(r.state, 0, ['Test Endless Tower']);
    for (let i = 0; i < 4; i++) s = act(s, { type: 'manual.draw', seat: 0, player: 0, count: 1 }).state;
    expect(s.zones[0]!.hand.length).toBeGreaterThan(7);
    s = passUntil(s, (x) => x.turn.active === 1);
    expect(s.zones[0]!.hand.length).toBeGreaterThan(7);
  });
});
