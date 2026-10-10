import { expect, it } from 'vitest';
import { fixtures, objectView, type CardDefinition, type GameState } from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';
import { game, real } from './auditGame';
import { nextTurn, onField, put } from './deckGame';

const settle = (s: GameState) => {
  for (let i = 0; i < 80 && s.pending; i++) {
    if (s.pending.kind === 'priority' && s.stack.length === 0 && s.triggerBatches.length === 0) break;
    if (s.pending.kind === 'order') s = decide(s, { kind: 'order', order: s.pending.items.map((x) => x.id) }).state;
    else if (s.pending.kind === 'targets') s = decide(s, { kind: 'targets', targets: s.pending.legal.map((l) => l[0]!) }).state;
    else if (s.pending.kind === 'optional') s = decide(s, { kind: 'optional', accept: true }).state;
    else s = decide(s, { kind: 'pass' }).state;
  }
  return s;
};

/** Seat 0 plays `cards` with `commander` in the command zone; stops at seat 0's first main phase. */
function commanderGame(cards: string[], commander: string, opponent: string[] = ['Plains']): GameState {
  const unique = (names: string[]) => [...new Set(names)];
  const defs = [...new Map([...cards, commander, ...opponent].map((n) => [real(n).oracleId, real(n)])).values()];
  const deckOf = (names: string[], cmd: CardDefinition[] = []) =>
    fixtures.deck(unique(names).map((n) => [real(n), Math.max(1, Math.floor(40 / unique(names).length))] as [CardDefinition, number]), cmd);
  const r = start(twoPlayerConfig(deckOf(cards, [real(commander)]), deckOf(opponent), { defs, format: 'commander' }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}
const endStepTrigger = (s: GameState, seat: number) =>
  passUntil(s, (x) => x.turn.active === seat && x.turn.step === 'end' && x.stack.length > 0 && x.pending?.kind === 'priority', 200);

it("Archivist of Gondor: the monarch's end step draws even if the crown moves in response", () => {
  let s = put(game(['Archivist of Gondor', 'Island']), 0, 'Archivist of Gondor', 'battlefield');
  s = act(s, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player: 0 }).state;
  s = endStepTrigger(s, 0);
  const hands = [s.zones[0]!.hand.length, s.zones[1]!.hand.length];
  s = act(s, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player: 1 }).state;
  s = settle(s);
  expect([s.zones[0]!.hand.length, s.zones[1]!.hand.length]).toEqual([hands[0]! + 1, hands[1]]);
});

it("Archivist of Gondor makes the monarch draw at that player's end step, and nobody when there is none", () => {
  let s = put(game(['Archivist of Gondor', 'Island']), 0, 'Archivist of Gondor', 'battlefield');
  // no monarch: your end step passes with nothing on the stack
  const quiet = passUntil(s, (x) => x.turn.step === 'cleanup' || (x.turn.step === 'end' && x.stack.length > 0), 100);
  expect(quiet.turn.step).toBe('cleanup');
  s = act(s, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player: 1 }).state;
  s = endStepTrigger(s, 1);
  const hand = s.zones[1]!.hand.length;
  s = settle(s);
  expect(s.zones[1]!.hand.length).toBe(hand + 1);
});

it('Archivist of Gondor: your commander, not another creature, dealing combat damage makes you the monarch if there is none', () => {
  let s = commanderGame(['Archivist of Gondor', 'Bastion Protector', 'Plains'], 'Verge Rangers');
  s = put(put(s, 0, 'Archivist of Gondor', 'battlefield'), 0, 'Bastion Protector', 'battlefield');
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.command[0]!, to: 'battlefield' }).state;
  s = nextTurn(s);
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Bastion Protector')[0]!, defender: 1 }] }).state;
  s = settle(passUntil(s, (x) => x.turn.step === 'main2' || x.stack.length > 0, 50));
  expect(s.designations.monarch ?? null).toBeNull();
  s = nextTurn(s);
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Verge Rangers')[0]!, defender: 1 }] }).state;
  s = settle(passUntil(s, (x) => x.turn.step === 'main2' || x.stack.length > 0, 50));
  expect(s.designations.monarch).toBe(0);
});

it('Beregond and Erkenbrand pump your creatures when a Human of yours enters, not for a non-Human or an opposing Human', () => {
  let s = game(['Beregond of the Guard', 'Erkenbrand, Lord of Westfold', 'Archon of Coronation', 'Weathered Wayfarer', 'Plains'], ['Weathered Wayfarer', 'Plains']);
  s = settle(put(s, 0, 'Beregond of the Guard', 'battlefield'));
  const beregond = onField(s, 'Beregond of the Guard')[0]!;
  const pt = (x: GameState) => [objectView(x, beregond).power, objectView(x, beregond).toughness, objectView(x, beregond).keywords?.includes('vigilance') ?? false];
  expect(pt(s)).toEqual([4, 4, true]); // 3/3 + its own entry
  s = settle(put(s, 0, 'Erkenbrand, Lord of Westfold', 'battlefield'));
  expect(pt(s)).toEqual([6, 5, true]); // Erkenbrand entering: Beregond's +1/+1 and Erkenbrand's own +1/+0
  const before = pt(s);
  s = settle(put(s, 0, 'Archon of Coronation', 'battlefield'));
  s = settle(put(s, 1, 'Weathered Wayfarer', 'battlefield'));
  expect(pt(s)).toEqual(before);
  s = settle(put(s, 0, 'Weathered Wayfarer', 'battlefield'));
  expect(pt(s)).toEqual([before[0] as number + 2, before[1] as number + 1, true]);
});

it('Éomer enters with a counter per other Human, crowns the target player and deals its power', () => {
  let s = game(['Éomer, King of Rohan', 'Verge Rangers', 'Weathered Wayfarer', 'Mountain']);
  s = put(put(s, 0, 'Verge Rangers', 'battlefield'), 0, 'Weathered Wayfarer', 'battlefield');
  s = put(s, 0, 'Éomer, King of Rohan', 'battlefield');
  const eomer = onField(s, 'Éomer, King of Rohan')[0]!;
  expect(s.objects[eomer]!.counters['+1/+1']).toBe(2);
  s = passUntil(s, (x) => x.pending?.kind === 'targets', 10);
  const life = s.players[1]!.life;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 1 }] }).state;
  s = settle(s);
  expect([s.designations.monarch, s.players[1]!.life]).toEqual([1, life - 4]);
});

it('Éomer deals damage equal to its last known power once it has left', () => {
  let s = game(['Éomer, King of Rohan', 'Verge Rangers', 'Mountain']);
  s = put(s, 0, 'Verge Rangers', 'battlefield');
  s = put(s, 0, 'Éomer, King of Rohan', 'battlefield');
  s = passUntil(s, (x) => x.pending?.kind === 'targets', 10);
  const life = s.players[1]!.life;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 0 }, { kind: 'player', seat: 1 }] }).state;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Éomer, King of Rohan')[0]!, to: 'graveyard' }).state;
  s = settle(s);
  expect(s.players[1]!.life).toBe(life - 3);
});

it('Faramir, Steward of Gondor crowns you for a legendary creature of mana value 4 or more, and makes two Soldiers at your end step as monarch', () => {
  let s = game(['Faramir, Steward of Gondor', 'Théoden, King of Rohan', 'Faramir, Prince of Ithilien', 'Plains']);
  s = settle(put(s, 0, 'Faramir, Steward of Gondor', 'battlefield'));
  s = settle(put(s, 0, 'Théoden, King of Rohan', 'battlefield'));
  expect(s.designations.monarch ?? null).toBeNull();
  const quiet = passUntil(s, (x) => x.turn.step === 'cleanup' || (x.turn.step === 'end' && x.stack.length > 0), 100);
  expect(quiet.turn.step).toBe('cleanup');
  s = settle(put(s, 0, 'Faramir, Prince of Ithilien', 'battlefield'));
  expect(s.designations.monarch).toBe(0);
  s = settle(endStepTrigger(s, 0));
  expect(onField(s, 'Human Soldier')).toHaveLength(2);
});

it('Boromir, Warden of the Tower sacrifices itself to make your creatures indestructible; Champions of Minas Tirith crowns you', () => {
  let s = game(['Boromir, Warden of the Tower', 'Champions of Minas Tirith', 'Plains']);
  s = settle(put(s, 0, 'Champions of Minas Tirith', 'battlefield'));
  expect(s.designations.monarch).toBe(0);
  s = put(s, 0, 'Boromir, Warden of the Tower', 'battlefield');
  s = settle(decide(s, { kind: 'activate', objectId: onField(s, 'Boromir, Warden of the Tower')[0]!, abilityIndex: 0 }).state);
  expect(onField(s, 'Boromir, Warden of the Tower')).toEqual([]);
  expect(objectView(s, onField(s, 'Champions of Minas Tirith')[0]!).keywords).toContain('indestructible');
});

it('Archivist of Gondor counts your commander even while an opponent controls it', () => {
  let s = commanderGame(['Archivist of Gondor', 'Plains'], 'Verge Rangers');
  s = put(s, 0, 'Archivist of Gondor', 'battlefield');
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.command[0]!, to: 'battlefield' }).state;
  const rangers = onField(s, 'Verge Rangers')[0]!;
  s = act(s, { type: 'manual.setController', seat: 0, objectId: rangers, controller: 1 }).state;
  s = passUntil(s, (x) => x.turn.active === 1 && x.pending?.kind === 'attackers');
  s = decide(s, { kind: 'attackers', attackers: [{ objectId: rangers, defender: 0 }] }).state;
  s = passUntil(s, (x) => x.pending?.kind === 'blockers' || x.turn.step === 'main2' || x.stack.length > 0, 50);
  if (s.pending?.kind === 'blockers') s = decide(s, { kind: 'blockers', blockers: [] }).state;
  s = settle(passUntil(s, (x) => x.turn.step === 'main2' || x.stack.length > 0, 50));
  expect(s.designations.monarch).toBe(0);
});
