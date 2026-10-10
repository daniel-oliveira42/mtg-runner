import { describe, expect, it } from 'vitest';
import { type GameState } from '@mtg-runner/engine';
import { act, decide } from '../../engine/test/helpers';
import { activate, game, mana } from './auditGame';
import { cast, nameOf, onField, put } from './deckGame';

const GRIST = 'Grist, the Hunger Tide';
function setup(): GameState {
  let s = game([GRIST, 'Bloodghast'], ['Azusa, Lost but Seeking']);
  s = put(put(s, 0, GRIST, 'battlefield'), 0, 'Bloodghast', 'battlefield');
  return put(s, 1, 'Azusa, Lost but Seeking', 'battlefield');
}
const minusTwo = (s: GameState) => activate(s, onField(s, GRIST)[0]!, 2);
const resolveTop = (s: GameState) => {
  const top = s.stack.at(-1)!.stackId;
  while (s.pending?.kind === 'priority' && s.stack.some(i => i.stackId === top)) s = decide(s, { kind: 'pass' }).state;
  return s;
};

it('Grist −2 targets only after the sacrifice, with a response window before the destruction', () => {
  let s = minusTwo(setup());
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack.at(-1)!.targetSpecs).toEqual([]);
  s = resolveTop(s);
  if (s.pending?.kind !== 'chooseObjects') throw new Error('missing sacrifice choice');
  expect(s.pending.min).toBe(0);
  s = decide(s, { kind: 'chooseObjects', objectIds: onField(s, 'Bloodghast') }).state;
  expect(onField(s, 'Bloodghast')).toEqual([]);
  if (s.pending?.kind !== 'targets') throw new Error('missing reflexive target choice');
  const azusa = onField(s, 'Azusa, Lost but Seeking')[0]!;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: azusa }] }).state;
  expect(s.stack).toHaveLength(1);
  expect(onField(s, 'Azusa, Lost but Seeking')).toHaveLength(1);
  s = resolveTop(s);
  expect(onField(s, 'Azusa, Lost but Seeking')).toEqual([]);
  expect(s.objects[onField(s, GRIST)[0]!]!.counters.loyalty).toBe(1);
});

it('Grist −2 declined: no sacrifice, no target, nothing destroyed', () => {
  let s = resolveTop(minusTwo(setup()));
  s = decide(s, { kind: 'chooseObjects', objectIds: [] }).state;
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack).toHaveLength(0);
  expect(onField(s, 'Bloodghast')).toHaveLength(1);
  expect(onField(s, 'Azusa, Lost but Seeking')).toHaveLength(1);
});

it('Squirming Emergence cannot target a card whose mana value exceeds the permanent cards in your graveyard', () => {
  let s = game(['Squirming Emergence', 'Gray Merchant of Asphodel', 'Bloodghast', 'Forest']);
  s = put(put(put(s, 0, 'Gray Merchant of Asphodel', 'graveyard'), 0, 'Bloodghast', 'graveyard'), 0, 'Forest', 'graveyard');
  s = put(s, 0, 'Squirming Emergence', 'hand');
  s = cast(mana(mana(s, 'B', 1), 'G', 2), 'Squirming Emergence');
  if (s.pending?.kind !== 'targets') throw new Error('missing target choice');
  // Two permanent cards plus a land: three. Gray Merchant (5) is out, Bloodghast (2) is in.
  const legal = s.pending.legal[0]!.map(t => (t.kind === 'object' ? nameOf(s, t.objectId) : t.kind));
  expect(legal).toEqual(['Bloodghast']);
  s = decide(s, { kind: 'targets', targets: [s.pending.legal[0]![0]!] }).state;
  s = resolveTop(s);
  expect(onField(s, 'Bloodghast')).toHaveLength(1);
});

it('Squirming Emergence fizzles if the count drops below the target mana value before resolving', () => {
  let s = game(['Squirming Emergence', 'Bloodghast', 'Forest']);
  s = put(put(s, 0, 'Bloodghast', 'graveyard'), 0, 'Forest', 'graveyard');
  s = put(s, 0, 'Squirming Emergence', 'hand');
  s = cast(mana(mana(s, 'B', 1), 'G', 2), 'Squirming Emergence');
  if (s.pending?.kind !== 'targets') throw new Error('missing target choice');
  const ghast = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Bloodghast')!;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: ghast }] }).state;
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Forest')!, to: 'exile' }).state;
  s = resolveTop(s);
  expect(onField(s, 'Bloodghast')).toEqual([]);
});

describe('Yawgmoth, Thran Physician', () => {
  const YAWG = 'Yawgmoth, Thran Physician';
  const setup = () => put(put(game([YAWG, 'Reassembling Skeleton', 'Bloodghast']), 0, YAWG, 'battlefield'), 0, 'Reassembling Skeleton', 'battlefield');
  const payAndTarget = (s: GameState, abilityIndex: number, target?: number) => {
    s = activate(s, onField(s, YAWG)[0]!, abilityIndex);
    if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target ?? onField(s, YAWG)[0]! }] }).state;
    if (s.pending?.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: onField(s, 'Reassembling Skeleton') }).state;
    return s;
  };

  it('can choose no target: pays the cost and draws without a −1/−1 counter', () => {
    let s = setup();
    const [life, hand] = [s.players[0]!.life, s.zones[0]!.hand.length];
    s = payAndTarget(s, 1);
    expect(s.stack.at(-1)!.targetSpecs).toEqual([]);
    expect(onField(s, 'Reassembling Skeleton')).toEqual([]);
    expect(s.players[0]!.life).toBe(life - 1);
    s = resolveTop(s);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(s.objects[onField(s, YAWG)[0]!]!.counters['-1/-1'] ?? 0).toBe(0);
  });

  it('with one target: −1/−1 counter and a card; an illegal target means no card either', () => {
    let s = put(setup(), 0, 'Bloodghast', 'battlefield');
    const ghast = onField(s, 'Bloodghast')[0]!;
    const hand = s.zones[0]!.hand.length;
    s = payAndTarget(s, 0, ghast);
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: ghast, to: 'hand' }).state;
    s = resolveTop(s);
    expect(s.zones[0]!.hand.length).toBe(hand + 1); // Bloodghast back in hand, no draw
    s = payAndTarget(put(s, 0, 'Reassembling Skeleton', 'battlefield'), 0, onField(s, YAWG)[0]!);
    s = resolveTop(s);
    expect(s.objects[onField(s, YAWG)[0]!]!.counters['-1/-1']).toBe(1);
  });
});
