import { expect, it } from 'vitest';
import { fixtures, objectView, TREASURE_TOKEN, type GameState } from '@mtg-runner/engine';
import { act, decide, multiplayerConfig, passUntil, start } from '../../engine/test/helpers';
import { game, mana, real } from './auditGame';
import { onField, put } from './deckGame';

function table(decks: string[][]): GameState {
  const all = new Map(decks.flat().map((n) => [real(n).oracleId, real(n)]));
  const deckOf = (names: string[]) => {
    const unique = [...new Set(names)];
    return fixtures.deck(unique.map((n) => [real(n), Math.max(1, Math.floor(40 / unique.length))]));
  };
  const r = start(multiplayerConfig(decks.map(deckOf), { defs: [...all.values()] }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const settle = (s: GameState) => {
  for (let i = 0; i < 60 && s.pending?.kind === 'priority' && (s.stack.length > 0 || s.triggerBatches.length > 0); i++) s = decide(s, { kind: 'pass' }).state;
  return s;
};
function castWith(s: GameState, name: string, target?: number): GameState {
  const p = s.pending;
  if (p?.kind !== 'priority') throw new Error('no priority');
  const opt = p.options.find((o) => o.kind === 'cast' && o.name === name);
  if (opt?.kind !== 'cast') throw new Error(`cannot cast ${name}`);
  s = decide(s, { kind: 'cast', objectId: opt.objectId }).state;
  if (target !== undefined && s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
  return settle(s);
}

/** Adeline attacks seat 2; seat 1 controls Grist. Stops at whatever the trigger asks. */
function adelineAttack(): GameState {
  let s = table([['Adeline, Resplendent Cathar', 'Plains'], ['Grist, the Hunger Tide', 'Forest'], ['Forest']]);
  s = put(s, 0, 'Adeline, Resplendent Cathar', 'battlefield');
  s = put(s, 1, 'Grist, the Hunger Tide', 'battlefield');
  s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > s.turn.number && x.pending?.kind === 'attackers');
  s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Adeline, Resplendent Cathar')[0]!, defender: 2 }] }).state;
  return passUntil(s, (x) => x.pending?.kind !== 'priority' || (x.stack.length === 0 && x.triggerBatches.length === 0), 20);
}
const humans = (s: GameState) => onField(s, 'Human').map((id) => [s.objects[id]!.attacking, s.objects[id]!.attackingPlaneswalker ?? null]);

it("Adeline's token for an opponent with a planeswalker may attack that planeswalker", () => {
  let s = adelineAttack();
  if (s.pending?.kind !== 'chooseObjects') throw new Error('missing planeswalker choice');
  const grist = onField(s, 'Grist, the Hunger Tide')[0]!;
  expect([s.pending.candidates, s.pending.min, s.pending.max]).toEqual([[grist], 0, 1]);
  s = decide(s, { kind: 'chooseObjects', objectIds: [grist] }).state;
  expect(humans(s).sort()).toEqual([[1, grist], [2, null]]);
  const loyalty = s.objects[grist]!.counters.loyalty!;
  s = passUntil(s, (x) => x.turn.step === 'main2' && x.stack.length === 0 && x.pending?.kind === 'priority', 50);
  expect(s.objects[grist]!.counters.loyalty).toBe(loyalty - 1);
});

it("Adeline's token attacks the player when no planeswalker is chosen", () => {
  let s = adelineAttack();
  if (s.pending?.kind !== 'chooseObjects') throw new Error('missing planeswalker choice');
  s = decide(s, { kind: 'chooseObjects', objectIds: [] }).state;
  expect(humans(s).sort()).toEqual([[1, null], [2, null]]);
});

it("Generous Gift: the controller gets the Elephant whether or not the permanent is destroyed, and only that controller", () => {
  let s = game(['Generous Gift', 'Plains'], ['Rampaging Baloths', 'Verge Rangers', 'Forest']);
  s = put(put(s, 1, 'Rampaging Baloths', 'battlefield'), 1, 'Verge Rangers', 'battlefield');
  const baloths = onField(s, 'Rampaging Baloths')[0]!;
  const rangers = onField(s, 'Verge Rangers')[0]!;
  s = act(s, { type: 'manual.addModifier', seat: 1, objectId: rangers, modifier: { keywords: ['indestructible'], until: 'endOfTurn' } }).state;
  s = put(put(s, 0, 'Generous Gift', 'hand'), 0, 'Generous Gift', 'hand');
  s = castWith(mana(s, 'W', 3), 'Generous Gift', baloths);
  expect(onField(s, 'Rampaging Baloths')).toEqual([]);
  s = castWith(mana(s, 'W', 3), 'Generous Gift', rangers);
  expect(onField(s, 'Verge Rangers')).toEqual([rangers]);
  expect(onField(s, 'Elephant').map((id) => [s.objects[id]!.controller, objectView(s, id).power])).toEqual([[1, 3], [1, 3]]);
});

it('Unbreakable Formation adds counters and vigilance only when cast in your main phase', () => {
  let s = game(['Unbreakable Formation', 'Verge Rangers', 'Plains']);
  s = put(s, 0, 'Verge Rangers', 'battlefield');
  const rangers = onField(s, 'Verge Rangers')[0]!;
  for (let i = 0; i < 3; i++) s = put(s, 0, 'Unbreakable Formation', 'hand');
  const kw = (x: GameState) => [...(objectView(x, rangers).keywords ?? [])].filter((k) => k === 'indestructible' || k === 'vigilance').sort();

  s = castWith(mana(s, 'W', 3), 'Unbreakable Formation');
  expect([s.objects[rangers]!.counters['+1/+1'], kw(s)]).toEqual([1, ['indestructible', 'vigilance']]);

  s = passUntil(s, (x) => x.turn.step === 'beginCombat' && x.pending?.kind === 'priority' && x.pending.seat === 0, 20);
  s = castWith(mana(s, 'W', 3), 'Unbreakable Formation');
  expect(s.objects[rangers]!.counters['+1/+1']).toBe(1);

  s = passUntil(s, (x) => x.turn.active === 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority' && x.pending.seat === 0, 200);
  expect(kw(s)).toEqual([]);
  s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'W', delta: 1 }).state;
  s = castWith(mana(s, 'W', 2), 'Unbreakable Formation');
  expect([s.objects[rangers]!.counters['+1/+1'], kw(s)]).toEqual([1, ['indestructible']]);
});

it('Mirkwood Bats drains for each token you create or sacrifice, not for tokens another player creates', () => {
  let s = put(game(['Mirkwood Bats', 'Swamp']), 0, 'Mirkwood Bats', 'battlefield');
  const life = () => s.players[1]!.life;
  const start = life();
  s = settle(act(s, { type: 'manual.createToken', seat: 0, token: TREASURE_TOKEN }).state);
  s = settle(act(s, { type: 'manual.createToken', seat: 0, token: TREASURE_TOKEN }).state);
  expect(life()).toBe(start - 2);
  s = settle(act(s, { type: 'manual.createToken', seat: 1, token: TREASURE_TOKEN }).state);
  expect(life()).toBe(start - 2);
  const mine = onField(s, 'Treasure').find((id) => s.objects[id]!.controller === 0)!;
  s = settle(act(s, { type: 'manual.produceMana', seat: 0, objectId: mine, pips: ['B'] }).state);
  expect(life()).toBe(start - 3);
  expect(onField(s, 'Treasure')).not.toContain(mine);
});
