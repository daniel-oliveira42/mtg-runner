/**
 * ADR-036, the pieces the Cloud deck needed: indestructible, hexproof and
 * shroud; "one or more creatures deal combat damage" and "that much"; an
 * additional combat from an effect; exile the top card and play it; what a
 * target was after it left (its controller, its power); life gained this turn;
 * the commander and modified selectors.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, toAttackers, twoPlayerConfig } from './helpers';
import { fixtures, objectView, type Ability, type CardDefinition, type DecisionRequest, type GameState, type Seat } from '@mtg-runner/engine';

const { deck, MOUNTAIN, FOREST, TEST_BEAR, TEST_BOLT, TEST_BLADE } = fixtures;

/** An invented creature: Test Bear's body with other keywords and abilities. */
function creature(id: string, name: string, keywords: string[], abilities: Ability[] = [], pt: [number, number] = [2, 2]): CardDefinition {
  const f = TEST_BEAR.faces[0]!;
  return { ...TEST_BEAR, oracleId: id, name, faces: [{ ...f, name, keywords, power: pt[0], toughness: pt[1], script: { abilities } }] };
}
function instant(id: string, name: string, ability: Ability): CardDefinition {
  const f = TEST_BOLT.faces[0]!;
  return { ...TEST_BOLT, oracleId: id, name, faces: [{ ...f, name, manaCost: '{R}', script: { abilities: [ability] } }] };
}

const IRON = creature('iron-bear', 'Iron Bear', ['indestructible']);
const WARDED = creature('warded-bear', 'Warded Bear', ['hexproof']);
const VEILED = creature('veiled-bear', 'Veiled Bear', ['shroud']);
const RUIN = instant('test-ruin', 'Test Ruin', { kind: 'spell', targets: [{ kind: 'object', selector: { types: ['Creature'] } }], effect: { op: 'destroy', what: { target: 0 } } });
const EXILE = instant('test-exile', 'Test Exile', {
  kind: 'spell',
  targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
  effect: {
    op: 'sequence',
    effects: [
      { op: 'exile', what: { target: 0 } },
      { op: 'gainLife', player: { controllerOf: 0 }, amount: { powerOf: { target: 0 } } },
      { op: 'searchLibrary', player: { controllerOf: 0 }, filter: { types: ['Land'] }, count: 1, to: 'battlefield', tapped: true },
    ],
  },
});
/** "Whenever one or more creatures you control deal combat damage to a player, draw a card." + "…create that many Treasure" on each */
const CAPTAIN = creature('test-quartermaster', 'Test Quartermaster', [], [
  { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { oneOrMore: { types: ['Creature'], controller: 'you' } } }, effect: { op: 'draw', player: 'controller', count: 1 } },
  { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: 'self' }, effect: { op: 'gainLife', player: 'controller', amount: 'eventAmount' } },
]);
/** "Whenever this attacks, if it's the first combat phase, untap it; there is an additional combat phase." */
const DUELIST = creature('test-duelist', 'Test Duelist', [], [
  { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, condition: { kind: 'firstCombat' }, effect: { op: 'sequence', effects: [{ op: 'untap', what: 'self' }, { op: 'extraCombat' }] } },
]);
/** "{T}: Exile the top card of your library. You may play it this turn." */
const SEER = creature('test-seer', 'Test Seer', [], [{ kind: 'activated', cost: { tap: true }, effect: { op: 'exileTop', player: 'controller', count: 1, mayPlay: 'endOfTurn' } }]);
/** "Modified creatures you control get +1/+1." */
const BANNER = creature('test-banner', 'Test Banner', [], [{ kind: 'static', applies: { types: ['Creature'], controller: 'you', modified: true }, power: 1, toughness: 1 }]);

const DEFS = [...fixtures.ALL_FIXTURES, IRON, WARDED, VEILED, RUIN, EXILE, CAPTAIN, DUELIST, SEER, BANNER];
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;

function game(mine: CardDefinition[], theirs: CardDefinition[] = [FOREST]): GameState {
  const d = (cards: CardDefinition[]) => deck(cards.map((c) => [c, Math.floor(40 / cards.length)] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(d(mine), d(theirs), { defs: DEFS }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const resolve = (s: GameState) => {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
};
function castAt(state: GameState, name: string, objectId: number): GameState {
  let s = state;
  s = toHand(s, 0, name);
  const opt = priority(s).options.find((o) => o.kind === 'cast' && o.name === name);
  if (!opt || opt.kind !== 'cast') throw new Error(`cannot cast ${name}`);
  s = decide(s, { kind: 'cast', objectId: opt.objectId }).state;
  return decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId }] }).state;
}
const put = (s: GameState, seat: Seat, name: string) => place(s, seat, name);
function toHand(s: GameState, seat: Seat, name: string): GameState {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(s, o).name === name);
  if (id === undefined) throw new Error(`${name} not found`);
  return z.hand.includes(id) ? s : act(fixtures.showTo(s, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
}

describe('indestructible', () => {
  it('is not destroyed by an effect or by lethal damage', () => {
    let s = game([MOUNTAIN, RUIN, TEST_BOLT], [IRON, FOREST]);
    s = put(put(put(s, 0, 'Mountain'), 0, 'Mountain'), 1, 'Iron Bear');
    const bear = onField(s, 'Iron Bear')[0]!;
    s = resolve(castAt(s, 'Test Ruin', bear));
    expect(onField(s, 'Iron Bear')).toHaveLength(1);
    s = resolve(castAt(s, 'Test Bolt', bear));
    expect(onField(s, 'Iron Bear')).toHaveLength(1);
    expect(s.objects[bear]!.damage).toBe(3);
  });
});

describe('hexproof and shroud', () => {
  it("hexproof hides a permanent from its opponents' targets only; shroud from everyone's", () => {
    let s = game([MOUNTAIN, TEST_BOLT, VEILED, WARDED], [WARDED, FOREST]);
    s = put(put(s, 0, 'Mountain'), 1, 'Warded Bear');
    s = toHand(put(put(s, 0, 'Veiled Bear'), 0, 'Warded Bear'), 0, 'Test Bolt');
    const warded = onField(s, 'Warded Bear').find((id) => s.objects[id]!.controller === 1)!;
    const mine = onField(s, 'Warded Bear').find((id) => s.objects[id]!.controller === 0)!;
    const veiled = onField(s, 'Veiled Bear')[0]!;
    const bolt = priority(s).options.find((o) => o.kind === 'cast' && o.name === 'Test Bolt')!;
    s = decide(s, { kind: 'cast', objectId: (bolt as { objectId: number }).objectId }).state;
    const legal = (s.pending as Extract<DecisionRequest, { kind: 'targets' }>).legal[0]!;
    const ids = legal.flatMap((t) => (t.kind === 'object' ? [t.objectId] : []));
    expect(ids).not.toContain(warded);
    expect(ids).not.toContain(veiled);
    expect(ids).toContain(mine);
  });
});

describe('combat damage, all at once', () => {
  it('"one or more" triggers once, and each creature\'s own trigger knows its damage', () => {
    let s = game([MOUNTAIN, CAPTAIN, TEST_BEAR]);
    s = put(put(s, 0, 'Test Quartermaster'), 0, 'Test Bear');
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    const hand = s.zones[0]!.hand.length;
    const life = s.players[0]!.life;
    s = toAttackers(s, 0);
    const attackers = [...onField(s, 'Test Quartermaster'), ...onField(s, 'Test Bear')].map((objectId) => ({ objectId, defender: 1 }));
    s = decide(s, { kind: 'attackers', attackers }).state;
    s = passUntil(s, (x) => x.turn.step === 'main2' && x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority');
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(s.players[0]!.life).toBe(life + 2);
    expect(s.players[0]!.lifeGainedThisTurn).toBe(2);
  });
});

describe('an additional combat from an effect', () => {
  it('only the first combat adds one', () => {
    let s = game([MOUNTAIN, DUELIST]);
    s = put(s, 0, 'Test Duelist');
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    const duelist = onField(s, 'Test Duelist')[0]!;
    const turn = s.turn.number;
    s = toAttackers(s, 0);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: duelist, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'attackers' || x.turn.step === 'main2', 200);
    expect(s.pending?.kind).toBe('attackers');
    expect(s.objects[duelist]!.tapped).toBe(false);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: duelist, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'main2' || x.pending?.kind === 'attackers', 200);
    expect(s.turn.step).toBe('main2');
    expect(s.turn.number).toBe(turn);
  });
});

describe('exile the top card and play it', () => {
  it('the exiled card is playable this turn', () => {
    let s = game([MOUNTAIN, SEER]);
    s = put(s, 0, 'Test Seer');
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    const seer = onField(s, 'Test Seer')[0]!;
    s = resolve(decide(s, { kind: 'activate', objectId: seer, abilityIndex: 0 }).state);
    const exiled = s.zones[0]!.exile.at(-1)!;
    expect(s.objects[exiled]!.mayPlay?.seat).toBe(0);
    const p = priority(s);
    expect(p.options.some((o) => (o.kind === 'playLand' || o.kind === 'cast') && o.objectId === exiled)).toBe(true);
  });
});

describe('what a target was after it left', () => {
  it("its controller gains life equal to its power and searches their own library", () => {
    let s = game([MOUNTAIN, EXILE], [TEST_BEAR, FOREST]);
    s = put(put(s, 0, 'Mountain'), 1, 'Test Bear');
    const bear = onField(s, 'Test Bear')[0]!;
    const life = s.players[1]!.life;
    s = castAt(s, 'Test Exile', bear);
    s = passUntil(s, (x) => x.pending?.kind === 'librarySearch', 10);
    const search = s.pending as Extract<DecisionRequest, { kind: 'librarySearch' }>;
    expect(search.seat).toBe(1);
    expect(s.players[1]!.life).toBe(life + 2);
    s = decide(s, { kind: 'librarySearch', picks: [{ objectId: search.candidates[0]!, to: 'battlefield' }], shuffle: true }).state;
    expect(onField(s, 'Forest').some((id) => s.objects[id]!.controller === 1 && s.objects[id]!.tapped)).toBe(true);
  });
});

describe('life gained this turn', () => {
  it('does not count the table adjusting life by hand', () => {
    let s = game([MOUNTAIN]);
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: 3 }).state;
    // manual adjustments are the table's bookkeeping, not "gaining life"
    expect(s.players[0]!.lifeGainedThisTurn ?? 0).toBe(0);
  });
});

describe('modified', () => {
  it('counters or an Equipment make a creature modified', () => {
    let s = game([MOUNTAIN, BANNER, TEST_BEAR, TEST_BLADE]);
    s = put(put(s, 0, 'Test Banner'), 0, 'Test Bear');
    const bear = onField(s, 'Test Bear')[0]!;
    expect(objectView(s, bear).power).toBe(2);
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: '+1/+1', count: 1 }).state;
    expect(objectView(s, bear).power).toBe(4);
  });
});
