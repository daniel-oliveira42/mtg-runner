import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';
import { game, mana, real } from './auditGame';
import { deckGame, nameOf, nextTurn, onField, put } from './deckGame';

const settle = (s: GameState, accept = true) => {
  for (let i = 0; i < 60 && s.pending; i++) {
    if (s.pending.kind === 'priority' && s.stack.length === 0 && s.triggerBatches.length === 0) break;
    if (s.pending.kind === 'order') s = decide(s, { kind: 'order', order: s.pending.items.map((x) => x.id) }).state;
    else if (s.pending.kind === 'optional') s = decide(s, { kind: 'optional', accept }).state;
    else if (s.pending.kind === 'targets') s = decide(s, { kind: 'targets', targets: s.pending.legal.map((l) => l[0]!) }).state;
    else if (s.pending.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: s.pending.candidates.slice(0, s.pending.min) }).state;
    else s = decide(s, { kind: 'pass' }).state;
  }
  return s;
};
const tokens = (s: GameState) => s.battlefield.filter((id) => objectView(s, id).isToken).map((id) => nameOf(s, id)).sort();

// Invented: a land that is also a creature, the one case where two of the "if"s hold at once.
const GROVE: CardDefinition = {
  ...fixtures.FOREST, oracleId: 'test-walking-grove', name: 'Test Walking Grove',
  faces: [{ ...fixtures.FOREST.faces[0]!, name: 'Test Walking Grove', types: ['Land', 'Creature'], subtypes: ['Forest', 'Dryad'], power: 1, toughness: 1 }],
};
const withGrove = (name: string) => (name === GROVE.name ? GROVE : real(name));

/** Old Rutstein enters with `top` on top of the library. */
function rutstein(top: string): GameState {
  let s = deckGame(withGrove, ['Old Rutstein', GROVE.name, 'Swamp', 'Bloodghast', 'Mayhem Devil']);
  const id = s.zones[0]!.library.find((o) => nameOf(s, o) === top)!;
  s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'library', position: 'top' }).state;
  return settle(put(s, 0, 'Old Rutstein', 'battlefield'));
}

it('Old Rutstein makes a Treasure and an Insect when the milled card is a land creature', () => {
  expect(tokens(rutstein(GROVE.name))).toEqual(['Insect', 'Treasure']);
});

it('Old Rutstein makes one token per kind of milled card', () => {
  expect(tokens(rutstein('Swamp'))).toEqual(['Treasure']);
  expect(tokens(rutstein('Bloodghast'))).toEqual(['Insect']);
  expect(tokens(rutstein('Mayhem Devil'))).toEqual(['Insect']);
});

it('Crown of Gondor: equip costs {4}, {1} while you are the monarch; a legendary creature entering makes you the monarch; +1/+1 per creature', () => {
  let s = game(['Crown of Gondor', 'Verge Rangers', 'Aragorn, King of Gondor', 'Plains']);
  s = put(put(s, 0, 'Crown of Gondor', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  const crown = onField(s, 'Crown of Gondor')[0]!;
  const rangers = onField(s, 'Verge Rangers')[0]!;
  const equipOptions = (x: GameState) => (x.pending?.kind === 'priority' ? x.pending.options.filter((o) => o.kind === 'activate' && o.objectId === crown) : []);
  expect(equipOptions(mana(s, 'W', 3))).toEqual([]);
  s = mana(s, 'W', 4);
  expect(equipOptions(s).map((o) => (o.kind === 'activate' ? o.abilityIndex : -1))).toEqual([2]);
  s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'W', delta: -1 }).state;
  for (let i = 0; i < 3; i++) s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: 'W', delta: -1 }).state;

  s = settle(put(s, 0, 'Aragorn, King of Gondor', 'battlefield'));
  expect(s.designations.monarch).toBe(0);
  s = mana(s, 'W', 1);
  expect(equipOptions(s).map((o) => (o.kind === 'activate' ? o.abilityIndex : -1))).toEqual([3]);
  s = decide(s, { kind: 'activate', objectId: crown, abilityIndex: 3 }).state;
  if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: rangers }] }).state;
  s = settle(s);
  expect(s.objects[crown]!.attachedTo).toBe(rangers);
  // Verge Rangers 3/3 + two creatures
  expect([objectView(s, rangers).power, objectView(s, rangers).toughness]).toEqual([5, 5]);
});

it('Crown of Gondor does not take the crown from an existing monarch', () => {
  let s = game(['Crown of Gondor', 'Aragorn, King of Gondor', 'Plains']);
  s = act(s, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player: 1 }).state;
  s = settle(put(put(s, 0, 'Crown of Gondor', 'battlefield'), 0, 'Aragorn, King of Gondor', 'battlefield'));
  // Aragorn's own trigger makes you the monarch; the Crown's intervening "if" must not fire on top of it
  expect(s.designations.monarch).toBe(0);
  expect(s.stack).toEqual([]);
});

it('Sephiroth, Fabled SOLDIER may sacrifice another creature to draw as it enters and as it attacks', () => {
  let s = game(['Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel', 'Verge Rangers', 'Swamp']);
  s = put(put(put(s, 0, 'Verge Rangers', 'battlefield'), 0, 'Verge Rangers', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  s = put(s, 0, 'Sephiroth, Fabled SOLDIER', 'battlefield');
  let hand = s.zones[0]!.hand.length;
  s = settle(s, false);
  expect([onField(s, 'Verge Rangers').length, s.zones[0]!.hand.length]).toEqual([3, hand]);

  s = nextTurn(s);
  hand = s.zones[0]!.hand.length;
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Sephiroth, Fabled SOLDIER')[0]!, defender: 1 }] }).state;
  const life = s.players[1]!.life;
  s = settle(s, true);
  expect([onField(s, 'Verge Rangers').length, s.zones[0]!.hand.length]).toEqual([2, hand + 1]);
  // the sacrificed creature dying drains through the second ability
  expect(s.players[1]!.life).toBe(life - 1);
});

it('Oath of Eorl makes two 1/1 Human Soldiers as it enters; the later chapters are buttons', () => {
  let s = game(['Oath of Eorl', 'Plains']);
  s = settle(put(s, 0, 'Oath of Eorl', 'battlefield'));
  expect(onField(s, 'Human Soldier').map((id) => [objectView(s, id).power, objectView(s, id).toughness])).toEqual([[1, 1], [1, 1]]);
  const oath = real('Oath of Eorl').faces[0]!.script!;
  expect(oath.assists?.map((a) => a.label)).toEqual(['II — 2 Cavaleiros', 'III — monarca']);
});

it('Old Rutstein mills again at the beginning of your upkeep', () => {
  let s = rutstein('Swamp');
  const graveyard = s.zones[0]!.graveyard.length;
  s = passUntil(s, (x) => x.turn.active === 0 && x.turn.step === 'upkeep' && x.stack.length > 0 && x.pending?.kind === 'priority');
  s = settle(s);
  expect(s.zones[0]!.graveyard.length).toBe(graveyard + 1);
  expect(tokens(s)).toHaveLength(2);
});

/** Seat 0 with Prosper as commander on the battlefield and Passionate Archaeologist; a Dark Ritual in exile it may play. */
function archaeologist(): GameState {
  const names = ['Passionate Archaeologist', 'Dark Ritual', 'Swamp'];
  const defs = [...names, 'Prosper, Tome-Bound', 'Plains'].map((n) => real(n));
  const deck = fixtures.deck(names.map((n) => [real(n), 13] as [CardDefinition, number]), [real('Prosper, Tome-Bound')]);
  let s = start(twoPlayerConfig(deck, fixtures.deck([[real('Plains'), 40]]), { defs, format: 'commander' })).state;
  s = passUntil(s, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.command[0]!, to: 'battlefield' }).state;
  s = put(s, 0, 'Passionate Archaeologist', 'battlefield');
  const ritual = s.zones[0]!.library.find((id) => nameOf(s, id) === 'Dark Ritual')!;
  s = act(fixtures.showTo(s, 0, ritual), { type: 'manual.moveCard', seat: 0, objectId: ritual, to: 'exile' }).state;
  const exiled = s.zones[0]!.exile.at(-1)!;
  return mana(act(s, { type: 'manual.grantPlay', seat: 0, objectId: exiled, to: 0, until: 'endOfTurn' }).state, 'B', 1);
}

it('Passionate Archaeologist: casting from exile with your commander out costs the opponent life equal to the mana value, even if the commander leaves in response', () => {
  let s = archaeologist();
  const life = s.players[1]!.life;
  s = decide(s, { kind: 'cast', objectId: s.zones[0]!.exile.at(-1)! }).state;
  s = passUntil(s, (x) => x.stack.some((i) => i.kind === 'triggered') && x.pending?.kind === 'priority', 10);
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Prosper, Tome-Bound')[0]!, to: 'graveyard' }).state;
  s = settle(s);
  expect(s.players[1]!.life).toBe(life - 1);
});

it('Passionate Archaeologist does nothing without a commander creature of yours on the battlefield', () => {
  let s = archaeologist();
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Prosper, Tome-Bound')[0]!, to: 'graveyard' }).state;
  s = settle(s);
  const life = s.players[1]!.life;
  s = settle(decide(s, { kind: 'cast', objectId: s.zones[0]!.exile.at(-1)! }).state);
  expect([s.players[1]!.life, s.stack]).toEqual([life, []]);
});
