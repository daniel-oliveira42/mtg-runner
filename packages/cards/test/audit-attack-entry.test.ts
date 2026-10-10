import { expect, it } from 'vitest';
import { fixtures, objectView, type GameState } from '@mtg-runner/engine';
import { act, decide, multiplayerConfig, passUntil, start } from '../../engine/test/helpers';
import { game, mana, real } from './auditGame';
import { nameOf, nextTurn, onField, put } from './deckGame';

/** One deck per seat, all from the shipped definitions; stops at seat 0's first main phase. */
function table(decks: string[][]): GameState {
  const all = new Map(decks.flat().map((n) => [real(n).oracleId, real(n)]));
  const deckOf = (names: string[]) => {
    const unique = [...new Set(names)];
    return fixtures.deck(unique.map((n) => [real(n), Math.max(1, Math.floor(40 / unique.length))]));
  };
  const r = start(multiplayerConfig(decks.map(deckOf), { defs: [...all.values()] }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}

const toMain2 = (s: GameState) =>
  passUntil(s, (x) => x.turn.step === 'main2' && x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
const hasMenace = (s: GameState, id: number) => objectView(s, id).keywords?.includes('menace') ?? false;

it("Frontier Warmonger gives menace to another player's creatures attacking one of your opponents, not to those attacking you", () => {
  let s = table([['Frontier Warmonger', 'Mountain'], ['Rampaging Baloths', 'Forest'], ['Forest']]);
  s = put(s, 0, 'Frontier Warmonger', 'battlefield');
  s = put(put(s, 1, 'Rampaging Baloths', 'battlefield'), 1, 'Rampaging Baloths', 'battlefield');
  const [toOpponent, toYou] = onField(s, 'Rampaging Baloths');
  s = passUntil(s, (x) => x.turn.active === 1 && x.pending?.kind === 'attackers');
  s = decide(s, { kind: 'attackers', attackers: [{ objectId: toOpponent!, defender: 2 }, { objectId: toYou!, defender: 0 }] }).state;
  s = passUntil(s, (x) => x.turn.step !== 'declareAttackers' || (x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority'));
  expect(hasMenace(s, toOpponent!)).toBe(true);
  expect(hasMenace(s, toYou!)).toBe(false);
});

function akiriTable(): GameState {
  let s = table([['Akiri, Fearless Voyager', 'Bastion Protector', 'Colossus Hammer', 'Plains'], ['Grist, the Hunger Tide', 'Forest'], ['Forest']]);
  s = put(s, 0, 'Akiri, Fearless Voyager', 'battlefield');
  for (let i = 0; i < 2; i++) s = put(put(s, 0, 'Bastion Protector', 'battlefield'), 0, 'Colossus Hammer', 'battlefield');
  const hammers = onField(s, 'Colossus Hammer');
  onField(s, 'Bastion Protector').forEach((id, i) => {
    s = act(s, { type: 'manual.attach', seat: 0, objectId: hammers[i]!, to: id }).state;
  });
  s = put(s, 1, 'Grist, the Hunger Tide', 'battlefield');
  // summoning sickness wears off on seat 0's next turn
  return passUntil(s, (x) => x.turn.active === 0 && x.turn.number > s.turn.number && x.pending?.kind === 'attackers');
}

it('Akiri draws once for each player attacked with equipped creatures', () => {
  let s = akiriTable();
  const [a, b] = onField(s, 'Bastion Protector');
  const hand = s.zones[0]!.hand.length;
  s = toMain2(decide(s, { kind: 'attackers', attackers: [{ objectId: a!, defender: 1 }, { objectId: b!, defender: 2 }] }).state);
  expect(s.zones[0]!.hand.length).toBe(hand + 2);
});

it('Akiri does not draw when equipped creatures attack only a planeswalker', () => {
  let s = akiriTable();
  const [a] = onField(s, 'Bastion Protector');
  const grist = onField(s, 'Grist, the Hunger Tide')[0]!;
  const hand = s.zones[0]!.hand.length;
  s = toMain2(decide(s, { kind: 'attackers', attackers: [{ objectId: a!, defender: 1, planeswalker: grist }] }).state);
  expect(s.zones[0]!.hand.length).toBe(hand);
});

/** Puts Éowyn onto the battlefield and stops at the choice of target for her trigger. */
function eowynTargets(opponent: string[]): GameState {
  let s = game(['Éowyn, Fearless Knight', 'Mountain'], opponent);
  for (const n of opponent) s = put(s, 1, n, 'battlefield');
  s = put(s, 0, 'Éowyn, Fearless Knight', 'battlefield');
  return passUntil(s, (x) => x.pending?.kind === 'targets', 10);
}

it('Éowyn, Fearless Knight can only target a creature with greater power than hers', () => {
  const s = eowynTargets(['Rampaging Baloths', 'Verge Rangers', 'Six']);
  if (s.pending?.kind !== 'targets') throw new Error('missing target choice');
  const legal = s.pending.legal[0]!.flatMap((t) => (t.kind === 'object' ? [nameOf(s, t.objectId)] : []));
  expect(legal).toEqual(['Rampaging Baloths']);
});

it("Éowyn, Fearless Knight compares with her last known power once she has left", () => {
  let s = eowynTargets(['Rampaging Baloths']);
  const baloths = onField(s, 'Rampaging Baloths')[0]!;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: baloths }] }).state;
  const eowyn = onField(s, 'Éowyn, Fearless Knight')[0]!;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: eowyn, to: 'graveyard' }).state;
  // 6 − 4 = 2: still more than nothing, no longer more than Éowyn's 3
  s = act(s, { type: 'manual.addModifier', seat: 1, objectId: baloths, modifier: { power: -4, until: 'endOfTurn' } }).state;
  while (s.stack.length > 0 && s.pending?.kind === 'priority') s = decide(s, { kind: 'pass' }).state;
  expect(onField(s, 'Rampaging Baloths')).toEqual([baloths]);
});

it('Éowyn, Shieldmaiden counts a Human that entered this turn and already left', () => {
  let s = game(['Éowyn, Shieldmaiden', 'Weathered Wayfarer', 'Island']);
  s = put(s, 0, 'Éowyn, Shieldmaiden', 'battlefield');
  s = nextTurn(s);
  s = put(s, 0, 'Weathered Wayfarer', 'battlefield');
  const wayfarer = onField(s, 'Weathered Wayfarer')[0]!;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: wayfarer, to: 'graveyard' }).state;
  s = passUntil(s, (x) => x.turn.step === 'beginCombat' && x.stack.length > 0 && x.pending?.kind === 'priority', 20);
  while (s.stack.length > 0 && s.pending?.kind === 'priority') s = decide(s, { kind: 'pass' }).state;
  expect(onField(s, 'Human Knight')).toHaveLength(2);
});

it('Éowyn, Shieldmaiden makes two hasty trampling Knights and draws once you control six Humans; nothing without a new Human', () => {
  const humans = ['Éowyn, Shieldmaiden', 'Verge Rangers', 'Combat Celebrant'];
  // after this turn's combat, so Éowyn's trigger has not seen them enter
  let s = toMain2(game([...humans, 'Weathered Wayfarer', 'Island']));
  for (const n of humans) s = put(s, 0, n, 'battlefield');
  s = nextTurn(s);
  const quiet = passUntil(s, (x) => x.turn.step === 'declareAttackers' || x.pending?.kind === 'attackers', 20);
  expect(onField(quiet, 'Human Knight')).toEqual([]);

  s = put(s, 0, 'Weathered Wayfarer', 'battlefield');
  s = passUntil(s, (x) => x.turn.step === 'beginCombat' && x.stack.length > 0 && x.pending?.kind === 'priority', 20);
  const hand = s.zones[0]!.hand.length;
  while (s.stack.length > 0 && s.pending?.kind === 'priority') s = decide(s, { kind: 'pass' }).state;
  const knights = onField(s, 'Human Knight');
  expect(knights.map((id) => [objectView(s, id).power, [...(objectView(s, id).keywords ?? [])].sort()])).toEqual([
    [2, ['haste', 'trample']],
    [2, ['haste', 'trample']],
  ]);
  expect(s.zones[0]!.hand.length).toBe(hand + 1);
});

it('Hurl Through Hell lets you cast the exiled creature with mana of any color', () => {
  let s = game(['Hurl Through Hell', 'Mountain'], ['Rampaging Baloths', 'Forest']);
  s = put(s, 0, 'Hurl Through Hell', 'hand');
  s = put(s, 1, 'Rampaging Baloths', 'battlefield');
  const baloths = onField(s, 'Rampaging Baloths')[0]!;
  s = mana(mana(s, 'B', 1), 'R', 4);
  const p = s.pending;
  if (p?.kind !== 'priority') throw new Error('no priority');
  const hurl = p.options.find((o) => o.kind === 'cast' && o.name === 'Hurl Through Hell');
  if (hurl?.kind !== 'cast') throw new Error('cannot cast Hurl Through Hell');
  s = decide(s, { kind: 'cast', objectId: hurl.objectId }).state;
  if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: baloths }] }).state;
  while (s.stack.length > 0 && s.pending?.kind === 'priority') s = decide(s, { kind: 'pass' }).state;
  expect(s.zones[1]!.exile.map((id) => nameOf(s, id))).toEqual(['Rampaging Baloths']);
  s = mana(s, 'R', 6);
  const q = s.pending;
  if (q?.kind !== 'priority') throw new Error('no priority');
  const again = q.options.find((o) => o.kind === 'cast' && o.name === 'Rampaging Baloths');
  if (again?.kind !== 'cast') throw new Error('cannot cast the exiled Baloths with red mana');
  s = decide(s, { kind: 'cast', objectId: again.objectId }).state;
  while (s.stack.length > 0 && s.pending?.kind === 'priority') s = decide(s, { kind: 'pass' }).state;
  expect(onField(s, 'Rampaging Baloths').map((id) => s.objects[id]!.controller)).toEqual([0]);
});
