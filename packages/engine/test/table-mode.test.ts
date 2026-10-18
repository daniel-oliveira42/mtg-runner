/**
 * Table mode (`play: 'table'`): the EDHPlay-style table. The engine keeps and
 * ships the state; the players move the phase marker, pass the turn and do
 * everything else with `manual.*`. No priority, triggers, combat damage, SBA
 * or scripts — and one seat alone is the goldfish.
 */
import { describe, expect, it } from 'vitest';
import { act, mono, multiplayerConfig, start, twoPlayerConfig } from './helpers';
import { apply, createGame, fixtures, objectView, project, type Action, type DeckList, type GameConfig, type GameState, type Seat } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR, TEST_ORACLE, TEST_COMMANDER, TEST_SHOCKLAND, TEST_WALKER, TEST_DORK, TEST_ANTHEM } = fixtures;

const mixed = (): DeckList =>
  fixtures.deck([
    [FOREST, 20],
    [TEST_BEAR, 10],
    [TEST_ORACLE, 4],
    [TEST_SHOCKLAND, 2],
    [TEST_WALKER, 2],
    [TEST_DORK, 2],
    [TEST_ANTHEM, 2],
  ]);

function goldfishConfig(extra: Partial<GameConfig> = {}): GameConfig {
  return { seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES, players: [{ name: 'Solo', deck: mixed() }], play: 'table', ...extra };
}

function tableOf(n: number, extra: Partial<GameConfig> = {}): GameConfig {
  return multiplayerConfig(Array.from({ length: n }, mixed), { play: 'table', ...extra });
}

/** Finds a card by name in the seat's hand or library. */
function find(state: GameState, seat: Seat, name: string): number {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return id;
}

function onField(state: GameState, seat: Seat, name: string): { state: GameState; id: number } {
  const s = act(fixtures.showTo(state, seat, find(state, seat, name)), { type: 'manual.moveCard', seat, objectId: find(state, seat, name), to: 'battlefield' }).state;
  return { state: s, id: s.battlefield[s.battlefield.length - 1]! };
}

describe('play mode: the default stays the scripted game', () => {
  it('omitted play is the same game as explicit scripted, and asks for priority after the pregame', () => {
    const config = twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY);
    const omitted = createGame(config);
    const explicit = createGame({ ...config, play: 'scripted' });
    expect(omitted.state).toEqual(explicit.state);
    expect(omitted.state.play).toBe('scripted');
    const r = start(config);
    expect(r.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(project(r.state, 0).play).toBe('scripted');
  });

  it('a scripted game still needs two players', () => {
    expect(() => createGame({ ...goldfishConfig(), play: 'scripted' })).toThrow(/two players/);
    expect(() => createGame({ ...goldfishConfig(), play: undefined })).toThrow(/two players/);
  });

  it('table mode refuses a bot seat', () => {
    const config = tableOf(2);
    config.players[1] = { ...config.players[1]!, manualAllowed: false };
    expect(() => createGame(config)).toThrow(/no bots/);
  });

  it('table mode refuses zero players', () => {
    expect(() => createGame({ ...goldfishConfig(), players: [] })).toThrow(/at least one/);
  });
});

describe('table mode: goldfish', () => {
  it('skips who-goes-first, keeps the London mulligan, and opens turn 1 on untap with nothing pending', () => {
    const r = createGame(goldfishConfig({ startingPlayer: 'd20' }));
    expect(r.state.firstPlayer).toBeNull();
    expect(r.steps.some((s) => s.event.type === 'startingRollMade' || s.event.type === 'startingPlayerChosen')).toBe(false);
    expect(r.pending).toMatchObject({ seat: 0, kind: 'mulligan' });

    const again = act(r.state, { type: 'decide', seat: 0, decisionId: r.pending!.id, choice: { kind: 'mulligan', keep: false } });
    expect(again.state.players[0]!.mulligans).toBe(1);
    expect(again.pending).toMatchObject({ seat: 0, kind: 'mulligan' });
    const keep = act(again.state, { type: 'decide', seat: 0, decisionId: again.pending!.id, choice: { kind: 'mulligan', keep: true } });
    expect(keep.pending).toMatchObject({ seat: 0, kind: 'bottom', count: 1 });
    const kept = act(keep.state, { type: 'decide', seat: 0, decisionId: keep.pending!.id, choice: { kind: 'bottom', objectIds: [keep.state.zones[0]!.hand[0]!] } });
    expect(kept.state.turn).toMatchObject({ number: 1, active: 0, step: 'untap' });
    expect(kept.pending).toBeNull();
    expect(kept.state.open).toEqual([]);
  });

  it('passing the turn adds one to the turn number, goes back to untap and keeps the same seat — nothing else moves', () => {
    let s = start(goldfishConfig()).state;
    s = act(s, { type: 'manual.setStep', seat: 0, step: 'main2' }).state;
    const before = { life: s.players[0]!.life, hand: [...s.zones[0]!.hand], field: [...s.battlefield], library: s.zones[0]!.library.length };
    const r = act(s, { type: 'manual.passTurn', seat: 0 });
    expect(r.state.turn).toMatchObject({ number: 2, active: 0, step: 'untap' });
    expect(r.pending).toBeNull();
    expect(r.state.players[0]!.life).toBe(before.life);
    expect(r.state.zones[0]!.hand).toEqual(before.hand);
    expect(r.state.battlefield).toEqual(before.field);
    expect(r.state.zones[0]!.library).toHaveLength(before.library);
    expect(r.steps.map((st) => st.event.type)).toEqual(['turnBegan', 'stepBegan']);
  });

  it('conceding the only seat ends the game', () => {
    const s = start(goldfishConfig()).state;
    const r = act(s, { type: 'concede', seat: 0 });
    expect(r.state.over).toEqual({ winner: null });
  });
});

describe('table mode: a table of humans', () => {
  it('after the pregame (d20 included) nothing is pending — no priority', () => {
    const r = start(tableOf(3, { startingPlayer: 'd20' }));
    expect(r.state.turn.number).toBe(1);
    expect(r.state.turn.step).toBe('untap');
    expect(r.pending).toBeNull();
    expect(r.state.turn.priority).toBeNull();
    for (const seat of [0, 1, 2] as const) expect(project(r.state, seat).pending).toBeNull();
  });

  it('only the active seat moves the marker or passes the turn; the turn goes round and the round bumps when it closes', () => {
    let s = start(tableOf(3)).state;
    expect(apply(s, { type: 'manual.setStep', seat: 1, step: 'draw' }).error).toMatch(/active player/);
    expect(apply(s, { type: 'manual.passTurn', seat: 2 }).error).toMatch(/active player/);
    s = act(s, { type: 'manual.setStep', seat: 0, step: 'beginCombat' }).state;
    expect(s.turn.step).toBe('beginCombat');
    s = act(s, { type: 'manual.setStep', seat: 0, step: 'upkeep' }).state; // back is fine: it's only a marker
    expect(s.turn.step).toBe('upkeep');
    s = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    expect(s.turn).toMatchObject({ number: 2, active: 1, round: 1, step: 'untap' });
    s = act(s, { type: 'manual.passTurn', seat: 1 }).state;
    s = act(s, { type: 'manual.passTurn', seat: 2 }).state;
    expect(s.turn).toMatchObject({ number: 4, active: 0, round: 2 });
  });

  it('the marker steps and the turn pass never untap, draw, change life, discard or fire a trigger', () => {
    let s = start(tableOf(2)).state;
    const oracle = onField(s, 0, 'Test Oracle'); // "At the beginning of your upkeep, you gain 1 life…"
    s = oracle.state;
    const land = onField(s, 0, 'Forest');
    s = act(land.state, { type: 'manual.tap', seat: 0, objectId: land.id, tapped: true }).state;
    s = act(s, { type: 'manual.draw', seat: 0, player: 0, count: 5 }).state; // 7 + 5 − 2 on the field = 10 in hand
    const hand = s.zones[0]!.hand.length;
    expect(hand).toBeGreaterThan(7);
    const library = s.zones[0]!.library.length;
    const life = s.players.map((p) => p.life);

    for (const step of ['upkeep', 'draw', 'main1', 'beginCombat', 'main2', 'end'] as const) s = act(s, { type: 'manual.setStep', seat: 0, step }).state;
    s = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    s = act(s, { type: 'manual.setStep', seat: 1, step: 'upkeep' }).state;
    s = act(s, { type: 'manual.passTurn', seat: 1 }).state;
    s = act(s, { type: 'manual.setStep', seat: 0, step: 'upkeep' }).state;

    expect(s.objects[land.id]!.tapped).toBe(true);
    expect(s.zones[0]!.hand).toHaveLength(hand);
    expect(s.zones[0]!.library).toHaveLength(library);
    expect(s.players.map((p) => p.life)).toEqual(life);
    expect(s.triggerBatches).toEqual([]);
    expect(s.stack).toEqual([]);
    expect(s.pending).toBeNull();
  });

  it('cast and activate are refused with the state untouched', () => {
    let s = start(tableOf(2)).state;
    const bear = find(s, 0, 'Test Bear');
    const cast = apply(s, { type: 'decide', seat: 0, decisionId: s.counters.decision - 1, choice: { kind: 'cast', objectId: bear } });
    expect(cast.error).toBeDefined();
    expect(cast.state).toBe(s);
    const dork = onField(s, 0, 'Test Dork');
    s = dork.state;
    const activate = apply(s, { type: 'decide', seat: 0, decisionId: s.counters.decision - 1, choice: { kind: 'activate', objectId: dork.id, abilityIndex: 0 } });
    expect(activate.error).toBeDefined();
    expect(activate.state).toBe(s);
  });

  it('the stack is a hand gesture: a card goes on it and off it to the graveyard without resolving', () => {
    const s = start(tableOf(2)).state;
    const bear = find(s, 0, 'Test Bear');
    const on = act(s, { type: 'manual.moveCard', seat: 0, objectId: bear, to: 'stack' }).state;
    expect(on.stack).toHaveLength(1);
    expect(on.stack[0]).toMatchObject({ kind: 'spell', scripted: false, controller: 0, name: 'Test Bear' });
    const item = on.stack[0]!.objectId!;
    expect(on.objects[item]!.zone).toBe('stack');
    expect(on.pending).toBeNull();
    const off = act(on, { type: 'manual.moveCard', seat: 0, objectId: item, to: 'graveyard' });
    expect(off.state.stack).toEqual([]);
    expect(off.state.zones[0]!.graveyard).toHaveLength(1);
    expect(off.state.battlefield).toEqual(s.battlefield);
  });

  it('the scripted game keeps the stack to itself', () => {
    const s = start(twoPlayerConfig(mono(TEST_BEAR), mono(TEST_BEAR))).state;
    const r = apply(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.hand[0]!, to: 'stack' });
    expect(r.error).toMatch(/stack/);
    expect(r.state).toBe(s);
  });

  it('commander damage is adjusted by hand, never below zero, and 21 eliminates nobody', () => {
    const cmdDeck = fixtures.deck([[FOREST, 99]], [TEST_COMMANDER]);
    let s = start(multiplayerConfig([cmdDeck, cmdDeck], { play: 'table', format: 'commander' })).state;
    const commander = s.players[1]!.commanders[0]!;
    let r = act(s, { type: 'manual.adjustCommanderDamage', seat: 0, player: 0, commander, delta: 15 });
    expect(r.steps.map((st) => st.event)).toContainEqual({ type: 'commanderDamageChanged', seat: 0, cardId: commander, delta: 15, total: 15, life: { before: 40, after: 25 } });
    s = act(r.state, { type: 'manual.adjustCommanderDamage', seat: 0, player: 0, commander, delta: 7 }).state;
    expect(s.players[0]!.commanderDamage[commander]).toBe(22);
    expect(s.players[0]!.lost).toBe(false);
    expect(s.over).toBeNull();
    s = act(s, { type: 'manual.adjustCommanderDamage', seat: 1, player: 0, commander, delta: -30 }).state;
    expect(s.players[0]!.commanderDamage[commander]).toBeUndefined();
    expect(project(s, 1).players[0]!.commanderDamage).toEqual({});

    expect(s.players[0]!.life).toBe(40);

    const scripted = start(multiplayerConfig([cmdDeck, cmdDeck], { format: 'commander' })).state;
    r = apply(scripted, { type: 'manual.adjustCommanderDamage', seat: 0, player: 0, commander, delta: 1 });
    expect(r.error).toMatch(/not available/);
  });

  it('commander damage takes life with it by default, in one action, unless asked not to', () => {
    const cmdDeck = fixtures.deck([[FOREST, 99]], [TEST_COMMANDER]);
    let s = start(multiplayerConfig([cmdDeck, cmdDeck], { play: 'table', format: 'commander' })).state;
    const commander = s.players[1]!.commanders[0]!;
    const r = act(s, { type: 'manual.adjustCommanderDamage', seat: 1, player: 0, commander, delta: 7 });
    expect(r.steps.map((st) => st.event)).toEqual([
      { type: 'commanderDamageChanged', seat: 0, cardId: commander, delta: 7, total: 7, life: { before: 40, after: 33 } },
      { type: 'lifeChanged', seat: 0, delta: -7, life: 33, reason: 'manual' },
    ]);
    s = r.state;
    expect(s.players[0]!.life).toBe(33);
    s = act(s, { type: 'manual.adjustCommanderDamage', seat: 1, player: 0, commander, delta: 2, life: false }).state;
    expect(s.players[0]!.commanderDamage[commander]).toBe(9);
    expect(s.players[0]!.life).toBe(33);
    // a correction gives the life back, clamped like the damage
    s = act(s, { type: 'manual.adjustCommanderDamage', seat: 1, player: 0, commander, delta: -20 }).state;
    expect(s.players[0]!.commanderDamage[commander]).toBeUndefined();
    expect(s.players[0]!.life).toBe(42);
  });

  it('no state-based actions: zero life, ten poison, lethal damage and zero toughness leave everything where it is', () => {
    let s = start(tableOf(2)).state;
    const bear = onField(s, 0, 'Test Bear');
    s = bear.state;
    s = { ...s, objects: { ...s.objects, [bear.id]: { ...s.objects[bear.id]!, damage: 5 } } }; // marked damage beyond toughness 2
    const other = onField(s, 0, 'Test Bear');
    s = act(other.state, { type: 'manual.addModifier', seat: 0, objectId: other.id, modifier: { toughness: -5, until: null } }).state;
    s = act(s, { type: 'manual.adjustLife', seat: 1, player: 1, delta: -100 }).state;
    s = act(s, { type: 'manual.setPlayerCounter', seat: 1, player: 1, counter: 'poison', count: 12 }).state;
    expect(s.battlefield).toContain(bear.id);
    expect(s.battlefield).toContain(other.id);
    expect(s.objects[bear.id]!.damage).toBe(5);
    expect(s.players[1]!.lost).toBe(false);
    expect(s.over).toBeNull();
  });

  it('only concede eliminates: the active seat leaving hands the turn on, the last one standing wins', () => {
    let s = start(tableOf(3)).state;
    s = act(s, { type: 'manual.setStep', seat: 0, step: 'main1' }).state;
    s = act(s, { type: 'concede', seat: 0 }).state;
    expect(s.turn).toMatchObject({ number: 2, active: 1, step: 'untap' });
    expect(s.pending).toBeNull();
    s = act(s, { type: 'concede', seat: 2 }).state;
    expect(s.turn.active).toBe(1);
    expect(s.over).toEqual({ winner: 1 });
  });

  it('cards enter as printed: no entering tapped, no entry question, no loyalty, no static from a script', () => {
    let s = start(tableOf(2)).state;
    const shock = onField(s, 0, 'Test Steam Gate');
    s = shock.state;
    expect(s.objects[shock.id]!.tapped).toBe(false);
    expect(s.entryChoices).toEqual([]);
    expect(s.pending).toBeNull();
    const walker = onField(s, 0, 'Test Swarm Queen');
    s = walker.state;
    expect(s.objects[walker.id]!.counters).toEqual({});
    expect(s.battlefield).toContain(walker.id); // zero loyalty, still there
    const bear = onField(s, 0, 'Test Bear');
    s = onField(bear.state, 0, 'Test Anthem').state;
    expect(objectView(s, bear.id)).toMatchObject({ power: 2, toughness: 2, scripted: false });
  });

  it('cards enter with their script ignored even when strict validation would refuse it', () => {
    const broken = { ...TEST_BEAR, oracleId: 'test-broken', name: 'Test Broken', faces: [{ ...TEST_BEAR.faces[0]!, name: 'Test Broken', script: { abilities: [], assists: [{ label: '', steps: [] }] } }] };
    const deck = fixtures.deck([[FOREST, 30], [broken as typeof TEST_BEAR, 10]]);
    const defs = [...fixtures.ALL_FIXTURES, broken as typeof TEST_BEAR];
    expect(() => createGame({ seed: 1, format: 'freeform', defs, players: [{ name: 'A', deck }, { name: 'B', deck }] })).toThrow();
    expect(() => createGame({ seed: 1, format: 'freeform', defs, players: [{ name: 'A', deck }], play: 'table' })).not.toThrow();
  });
});

describe('table mode: mana', () => {
  it('tapping a land with one basic type printed adds to that mana counter; untapping does not take it back; passing the turn zeroes it', () => {
    let s = start(goldfishConfig()).state;
    const a = onField(s, 0, 'Forest');
    const b = onField(a.state, 0, 'Forest');
    s = act(b.state, { type: 'manual.tap', seat: 0, objectId: a.id, tapped: true }).state;
    s = act(s, { type: 'manual.tap', seat: 0, objectId: b.id, tapped: true }).state;
    expect(s.players[0]!.counters['mana:G']).toBe(2);
    s = act(s, { type: 'manual.tap', seat: 0, objectId: a.id, tapped: false }).state;
    expect(s.players[0]!.counters['mana:G']).toBe(2);
    s = act(s, { type: 'manual.setPlayerCounter', seat: 0, player: 0, counter: 'mana:G', count: 1 }).state; // spent one by hand
    s = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    expect(s.players[0]!.counters['mana:G']).toBeUndefined();
  });

  it('a land with two basic types adds nothing by itself', () => {
    let s = start(goldfishConfig()).state;
    const shock = onField(s, 0, 'Test Steam Gate'); // Island Mountain
    s = act(shock.state, { type: 'manual.tap', seat: 0, objectId: shock.id, tapped: true }).state;
    expect(s.players[0]!.counters).toEqual({});
  });

  it('the payment pool, extra combats, play permissions and the loop shortcut are scripted-only', () => {
    let s = start(goldfishConfig()).state;
    const land = onField(s, 0, 'Forest');
    s = land.state;
    for (const action of [
      { type: 'manual.addMana', seat: 0, player: 0, pip: 'G', delta: 1 },
      { type: 'manual.produceMana', seat: 0, objectId: land.id, pips: ['G'] },
      { type: 'manual.addCombat', seat: 0 },
      { type: 'declareLoop', seat: 0 },
    ] satisfies Action[]) {
      const r = apply(s, action);
      expect(r.error).toBeDefined();
      expect(r.state).toBe(s);
    }
  });

  it('table-only gestures are refused in the scripted game', () => {
    const s = start(twoPlayerConfig(mono(TEST_BEAR), mono(TEST_BEAR))).state;
    expect(apply(s, { type: 'manual.passTurn', seat: 0 }).error).toMatch(/not available/);
    expect(apply(s, { type: 'manual.setStep', seat: 0, step: 'main2' }).error).toMatch(/not available/);
  });
});

describe('table mode: what has an expiry expires with the turn', () => {
  it('a top reveal "until end of turn" ends when the turn passes', () => {
    let s = start(tableOf(2)).state;
    s = act(s, { type: 'manual.revealTop', seat: 0, count: 1 }).state;
    expect(s.reveals).toHaveLength(1);
    s = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    expect(s.reveals).toEqual([]);
  });

  it('a library search opened by hand is the one thing asked mid-game, and closing it leaves nothing pending', () => {
    let s = start(goldfishConfig()).state;
    const r = act(s, { type: 'manual.searchLibrary', seat: 0 });
    expect(r.pending).toMatchObject({ kind: 'librarySearch', seat: 0 });
    s = act(r.state, { type: 'decide', seat: 0, decisionId: r.pending!.id, choice: { kind: 'librarySearch', picks: [], shuffle: false } }).state;
    expect(s.pending).toBeNull();
  });
});
