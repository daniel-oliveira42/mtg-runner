import { expect, it } from 'vitest';
import { castCost, fixtures, objectView, type Ability, type CardDefinition, type GameState, type Seat, type Selector } from '@mtg-runner/engine';
import { act, decide, multiplayerConfig, passUntil, start, twoPlayerConfig } from './helpers';

const creature = (name: string, abilities: Ability[], power = 2): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, power, toughness: 3, oracleText: '', script: { abilities } }],
});
const gain = { op: 'gainLife', player: 'controller', amount: 1 } as const;
const bear: Selector = { types: ['Creature'], subtypes: ['Bear'] };

const playerWatch = creature('Test Raid Scout', [
  { kind: 'triggered', trigger: { on: 'attacks', which: { oneOrMore: { types: ['Creature'], controller: 'you', attackingPlayer: true }, perDefender: true } }, effect: gain },
]);
const opponentWatch = creature('Test Feud Herald', [
  { kind: 'triggered', trigger: { on: 'attacks', which: { types: ['Creature'], attackingOpponent: true } }, effect: gain },
]);
const knight = creature('Test Bold Knight', [
  { kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'exile', what: { target: 0 } },
    targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'opponent', greaterPowerThanSelf: true } }] },
], 3);
const giant = creature('Test Hill Giant', [], 5);
const shield = creature('Test Shield Captain', [
  { kind: 'triggered', trigger: { on: 'beginningOfCombat', whose: 'you' },
    condition: { kind: 'compare', left: { enteredThisTurn: { ...bear, controller: 'you', excludeSelf: true } }, op: '>=', right: 1 }, effect: gain },
]);
const granter: CardDefinition = {
  ...fixtures.TEST_BEAR, oracleId: 'test-hurl-lever', name: 'Test Hurl Lever',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Hurl Lever', types: ['Land'], subtypes: [], oracleText: '', script: { abilities: [
    { kind: 'activated', cost: { tap: true }, effect: { op: 'grantPlay', what: { inZone: 'exile', of: 'opponents' }, until: 'endOfTurn', anyColor: true } },
  ] } }],
};
const defs = [playerWatch, opponentWatch, knight, giant, shield, granter, fixtures.TEST_BEAR, fixtures.TEST_WALKER, fixtures.FOREST];
const deck = fixtures.deck([...defs.map((d) => [d, 3] as [CardDefinition, number]), [fixtures.FOREST, 10]]);

const named = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
function put(s: GameState, seat: Seat, name: string, to: 'battlefield' | 'exile' = 'battlefield'): GameState {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(s, o).name === name)!;
  return act(fixtures.showTo(s, seat, id), { type: 'manual.moveCard', seat, objectId: id, to }).state;
}
const settle = (s: GameState) => passUntil(s, (x) => x.pending?.kind !== 'priority' || (x.stack.length === 0 && x.triggerBatches.length === 0));
const main1 = (s: GameState, seat: Seat) => passUntil(s, (x) => x.turn.active === seat && x.turn.step === 'main1' && x.pending?.kind === 'priority' && x.stack.length === 0);
const three = () => main1(start(multiplayerConfig([deck, deck, deck], { defs })).state, 0);
const two = () => main1(start(twoPlayerConfig(deck, deck, { defs })).state, 0);
const attackers = (s: GameState, seat: Seat) => passUntil(s, (x) => x.turn.active === seat && x.pending?.kind === 'attackers');
const afterAttack = (s: GameState, step: GameState['turn']['step'] = 'main2') => passUntil(s, (x) => x.turn.step === step && x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);

it('attackingPlayer with perDefender fires once per player attacked, never for a planeswalker', () => {
  let s = put(three(), 0, playerWatch.name);
  for (let i = 0; i < 3; i++) s = put(s, 0, fixtures.TEST_BEAR.name);
  s = put(s, 1, fixtures.TEST_WALKER.name);
  const [a, b, c] = named(s, fixtures.TEST_BEAR.name).filter((id) => s.objects[id]!.controller === 0);
  const walker = named(s, 'Test Swarm Queen')[0]!;
  s = attackers(main1(s, 1), 0);
  const life = s.players[0]!.life;
  s = afterAttack(decide(s, { kind: 'attackers', attackers: [
    { objectId: a!, defender: 1 }, { objectId: b!, defender: 1 }, { objectId: c!, defender: 2 },
  ] }).state);
  expect(s.players[0]!.life).toBe(life + 2);

  s = attackers(s, 0);
  const before = s.players[0]!.life;
  s = afterAttack(decide(s, { kind: 'attackers', attackers: [{ objectId: a!, defender: 1, planeswalker: walker }] }).state);
  expect(s.players[0]!.life).toBe(before);
});

it("attackingOpponent sees any player's creatures attacking one of your opponents, not those attacking you", () => {
  let s = put(three(), 0, opponentWatch.name);
  for (let i = 0; i < 3; i++) s = put(s, 1, fixtures.TEST_BEAR.name);
  const [a, b, c] = named(s, fixtures.TEST_BEAR.name);
  s = attackers(s, 1);
  const life = s.players[0]!.life;
  s = afterAttack(decide(s, { kind: 'attackers', attackers: [
    { objectId: a!, defender: 2 }, { objectId: b!, defender: 2 }, { objectId: c!, defender: 0 },
  ] }).state, 'declareAttackers');
  expect(s.players[0]!.life).toBe(life + 2);
});

it('greaterPowerThanSelf offers only creatures with more power than the source', () => {
  let s = put(put(put(two(), 1, giant.name), 1, fixtures.TEST_BEAR.name), 1, knight.name);
  s = put(s, 0, knight.name);
  s = passUntil(s, (x) => x.pending?.kind === 'targets', 10);
  if (s.pending?.kind !== 'targets') throw new Error('missing targets');
  const legal = s.pending.legal[0]!.flatMap((t) => (t.kind === 'object' ? [objectView(s, t.objectId).name] : []));
  expect(legal).toEqual([giant.name]);
});

it('greaterPowerThanSelf uses the last known power of a source that left, across a saved game, then forgets it', () => {
  for (const [shrink, survives] of [[-3, true], [-1, false]] as const) {
    let s = put(put(two(), 1, giant.name), 0, knight.name);
    const giantId = named(s, giant.name)[0]!;
    const knightId = named(s, knight.name)[0]!;
    s = passUntil(s, (x) => x.pending?.kind === 'targets', 10);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: giantId }] }).state;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: knightId, to: 'graveyard' }).state;
    expect(s.departedSourcePower).toEqual({ [knightId]: 3 });
    s = JSON.parse(JSON.stringify(s)) as GameState;
    // 5 − 3 = 2 is no longer more than the knight's 3; 5 − 1 = 4 still is
    s = act(s, { type: 'manual.addModifier', seat: 1, objectId: giantId, modifier: { power: shrink, until: 'endOfTurn' } }).state;
    s = settle(s);
    expect(named(s, giant.name).length === 1).toBe(survives);
    expect(s.departedSourcePower).toBeUndefined();
  }
});

it('enteredThisTurn counts what entered under your control and left, not what entered under another player, and resets each turn', () => {
  let s = put(two(), 0, shield.name);
  s = main1(s, 1);
  s = put(s, 1, fixtures.TEST_BEAR.name); // under seat 1's control
  s = main1(s, 0);
  const life = s.players[0]!.life;
  s = settle(passUntil(s, (x) => x.turn.step === 'beginCombat', 20));
  expect(s.players[0]!.life).toBe(life);

  s = main1(s, 0);
  s = put(s, 0, fixtures.TEST_BEAR.name);
  const bearId = named(s, fixtures.TEST_BEAR.name).find((id) => s.objects[id]!.controller === 0)!;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: bearId, to: 'graveyard' }).state;
  s = settle(passUntil(s, (x) => x.turn.step === 'beginCombat', 20));
  expect(s.players[0]!.life).toBe(life + 1);
  s = main1(s, 1);
  expect(s.enteredThisTurn).toBeUndefined();
});

it('a play permission with anyColor turns colored symbols into generic for that seat only; {C} stays colorless', () => {
  let s = put(two(), 1, fixtures.TEST_BEAR.name, 'exile');
  const exiled = s.zones[1]!.exile[0]!;
  const plain = castCost(s, 0, s.objects[exiled]!.cardId, 'exile', '{1}{G}{G}{C}{W/U}', exiled);
  expect([plain.generic, plain.pips.G, plain.pips.C, plain.hybrid.length]).toEqual([1, 2, 1, 1]);
  s = put(s, 0, granter.name);
  s = settle(decide(s, { kind: 'activate', objectId: named(s, granter.name)[0]!, abilityIndex: 0 }).state);
  expect(s.objects[exiled]!.mayPlay).toMatchObject({ seat: 0, anyColor: true });
  const any = castCost(s, 0, s.objects[exiled]!.cardId, 'exile', '{1}{G}{G}{C}{W/U}', exiled);
  expect([any.generic, any.pips.G, any.pips.C, any.hybrid.length]).toEqual([4, 0, 1, 0]);
  expect(castCost(s, 1, s.objects[exiled]!.cardId, 'exile', '{1}{G}', exiled).pips.G).toBe(1);

  for (let i = 0; i < 2; i++) s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'R', delta: 1 }).state;
  const p = s.pending;
  if (p?.kind !== 'priority') throw new Error('no priority');
  expect(p.options.some((o) => o.kind === 'cast' && o.objectId === exiled)).toBe(true);
  s = settle(decide(s, { kind: 'cast', objectId: exiled }).state);
  expect(named(s, fixtures.TEST_BEAR.name).map((id) => s.objects[id]!.controller)).toEqual([0]);
});
