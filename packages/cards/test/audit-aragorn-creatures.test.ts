import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';
import { game, mana, real } from './auditGame';
import { nextTurn, onField, put } from './deckGame';

const settle = (s: GameState, accept = true) => {
  for (let i = 0; i < 80 && s.pending; i++) {
    if (s.pending.kind === 'priority' && s.stack.length === 0 && s.triggerBatches.length === 0) break;
    if (s.pending.kind === 'order') s = decide(s, { kind: 'order', order: s.pending.items.map((x) => x.id) }).state;
    else if (s.pending.kind === 'targets') s = decide(s, { kind: 'targets', targets: s.pending.legal.map((l) => l[0]!) }).state;
    else if (s.pending.kind === 'optional') s = decide(s, { kind: 'optional', accept }).state;
    else s = decide(s, { kind: 'pass' }).state;
  }
  return s;
};
const kw = (s: GameState, id: number) => objectView(s, id).keywords ?? [];
const draw = (s: GameState, seat: number) => settle(act(s, { type: 'manual.draw', seat, player: seat, count: 1 }).state);

it('Frontline Medic: battalion still makes your creatures indestructible if an attacker leaves in response', () => {
  let s = game(['Frontline Medic', 'Verge Rangers', 'Plains']);
  s = put(put(put(s, 0, 'Frontline Medic', 'battlefield'), 0, 'Verge Rangers', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  s = nextTurn(s);
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  const [a, b] = onField(s, 'Verge Rangers');
  const medic = onField(s, 'Frontline Medic')[0]!;
  s = decide(s, { kind: 'attackers', attackers: [medic, a!, b!].map((objectId) => ({ objectId, defender: 1 })) }).state;
  s = passUntil(s, (x) => x.stack.length > 0 && x.pending?.kind === 'priority', 10);
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: b!, to: 'graveyard' }).state;
  s = settle(s);
  expect(kw(s, medic)).toContain('indestructible');
});

it('Frontline Medic needs two other attackers', () => {
  let s = game(['Frontline Medic', 'Verge Rangers', 'Plains']);
  s = put(put(s, 0, 'Frontline Medic', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  s = nextTurn(s);
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  const medic = onField(s, 'Frontline Medic')[0]!;
  s = decide(s, { kind: 'attackers', attackers: [medic, onField(s, 'Verge Rangers')[0]!].map((objectId) => ({ objectId, defender: 1 })) }).state;
  s = passUntil(s, (x) => x.turn.step === 'declareBlockers' || x.pending?.kind === 'blockers' || x.stack.length > 0, 20);
  expect(s.stack).toEqual([]);
  expect(kw(s, medic)).not.toContain('indestructible');
});

it('Prince Imrahil makes a Soldier for the second card you draw each turn, only once, and again next turn', () => {
  let s = put(game(['Prince Imrahil the Fair', 'Island']), 0, 'Prince Imrahil the Fair', 'battlefield');
  // the first turn may or may not have had a draw step: bring it to one card drawn
  if (!s.players[0]!.cardsDrawnThisTurn) s = draw(s, 0);
  expect([s.players[0]!.cardsDrawnThisTurn, onField(s, 'Human Soldier').length]).toEqual([1, 0]);
  s = draw(s, 0);
  expect(onField(s, 'Human Soldier')).toHaveLength(1);
  s = draw(draw(s, 0), 0);
  expect(onField(s, 'Human Soldier')).toHaveLength(1);
  s = nextTurn(s); // draw step: first card of the turn
  expect(onField(s, 'Human Soldier')).toHaveLength(1);
  s = draw(s, 0);
  expect(onField(s, 'Human Soldier')).toHaveLength(2);
  s = draw(s, 1); // an opponent's second card is theirs
  s = draw(s, 1);
  expect(onField(s, 'Human Soldier')).toHaveLength(2);
});

it("Bastion Protector gives commander creatures you control +2/+2 and indestructible", () => {
  const names = ['Bastion Protector', 'Verge Rangers', 'Plains'];
  const defs = [...names, 'Aragorn, King of Gondor'].map((n) => real(n));
  const deck = fixtures.deck(names.map((n) => [real(n), 13] as [CardDefinition, number]), [real('Aragorn, King of Gondor')]);
  let s = start(twoPlayerConfig(deck, fixtures.deck([[real('Plains'), 40]]), { defs, format: 'commander' })).state;
  s = passUntil(s, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
  s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.command[0]!, to: 'battlefield' }).state);
  s = put(put(s, 0, 'Bastion Protector', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  const aragorn = onField(s, 'Aragorn, King of Gondor')[0]!;
  const rangers = onField(s, 'Verge Rangers')[0]!;
  expect([objectView(s, aragorn).power, objectView(s, aragorn).toughness, kw(s, aragorn).includes('indestructible')]).toEqual([6, 6, true]);
  expect([objectView(s, rangers).power, kw(s, rangers).includes('indestructible')]).toEqual([3, false]);
});

it('Lossarnach Captain taps an opposing creature when a Human of yours enters, and makes a Soldier each upkeep', () => {
  let s = game(['Lossarnach Captain', 'Weathered Wayfarer', 'Plains'], ['Rampaging Baloths', 'Forest']);
  s = put(s, 1, 'Rampaging Baloths', 'battlefield');
  const baloths = onField(s, 'Rampaging Baloths')[0]!;
  s = settle(put(s, 0, 'Lossarnach Captain', 'battlefield'));
  expect(s.objects[baloths]!.tapped).toBe(true);
  expect(kw(s, onField(s, 'Lossarnach Captain')[0]!)).toContain('first strike');
  s = act(s, { type: 'manual.tap', seat: 1, objectId: baloths, tapped: false }).state;
  s = settle(put(s, 0, 'Weathered Wayfarer', 'battlefield'));
  expect(s.objects[baloths]!.tapped).toBe(true);
  s = settle(passUntil(s, (x) => x.turn.active === 0 && x.turn.step === 'upkeep' && x.stack.length > 0 && x.pending?.kind === 'priority', 200));
  expect(onField(s, 'Human Soldier')).toHaveLength(1);
});

it('Riders of Rohan makes two hasty trampling Human Knights as it enters', () => {
  const s = settle(put(game(['Riders of Rohan', 'Plains']), 0, 'Riders of Rohan', 'battlefield'));
  expect(onField(s, 'Human Knight').map((id) => [objectView(s, id).power, [...kw(s, id)].sort()])).toEqual([
    [2, ['haste', 'trample']],
    [2, ['haste', 'trample']],
  ]);
});

it('Gilraen exiles another creature of yours and may return it at once', () => {
  let s = game(['Gilraen, Dúnedain Protector', 'Verge Rangers', 'Plains']);
  s = put(put(s, 0, 'Gilraen, Dúnedain Protector', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  s = nextTurn(s);
  const rangers = onField(s, 'Verge Rangers')[0]!;
  s = decide(mana(s, 'W', 2), { kind: 'activate', objectId: onField(s, 'Gilraen, Dúnedain Protector')[0]!, abilityIndex: 0 }).state;
  if (s.pending?.kind === 'targets') {
    expect(s.pending.legal[0]!.map((t) => (t.kind === 'object' ? t.objectId : -1))).toEqual([rangers]);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: rangers }] }).state;
  }
  s = settle(s, true);
  const back = onField(s, 'Verge Rangers');
  expect(back).toHaveLength(1);
  expect(back[0]).not.toBe(rangers);
});

it('Coppercoat Vanguard gives each other Human you control +1/+0', () => {
  let s = game(['Coppercoat Vanguard', 'Verge Rangers', 'Plains'], ['Weathered Wayfarer', 'Plains']);
  s = put(put(s, 0, 'Coppercoat Vanguard', 'battlefield'), 0, 'Verge Rangers', 'battlefield');
  s = put(s, 1, 'Weathered Wayfarer', 'battlefield');
  const p = (n: string) => objectView(s, onField(s, n)[0]!).power;
  expect([p('Coppercoat Vanguard'), p('Verge Rangers'), p('Weathered Wayfarer')]).toEqual([2, 4, 1]);
});
