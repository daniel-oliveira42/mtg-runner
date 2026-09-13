/**
 * Equipment as a rule (ADR-031): equip is a sorcery-speed activated ability
 * that attaches, "equipped creature gets…" is a static on the host, an
 * Equipment whose host leaves stays on the battlefield unattached, and Cloud's
 * shape — attach on ETB, draw per equipped attacker, Treasures at power 7.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, mono, passUntil, place, start, twoPlayerConfig } from './helpers';
import { fixtures, objectView, type DecisionRequest, type GameState, type Seat } from '@mtg-runner/engine';

const { deck, MOUNTAIN, FOREST, TEST_BEAR, TEST_BLADE, TEST_CAPTAIN, TEST_HAMMER } = fixtures;

const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;

function main(state: GameState, seat: Seat = 0, later = false): GameState {
  const from = state.turn.number;
  return passUntil(state, (x) => x.turn.active === seat && (!later || x.turn.number > from) && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}

function resolve(s: GameState): GameState {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
}

function equip(s: GameState, equipmentName: string, creature: number): GameState {
  const eq = onField(s, equipmentName)[0]!;
  const opt = priority(s).options.find((o) => o.kind === 'activate' && o.objectId === eq);
  if (!opt || opt.kind !== 'activate') throw new Error(`cannot equip ${equipmentName}`);
  s = decide(s, { kind: 'activate', objectId: eq, abilityIndex: opt.abilityIndex }).state;
  s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: creature }] }).state;
  return resolve(s);
}

function withBearAndBlade(): GameState {
  const r = start(twoPlayerConfig(deck([[TEST_BLADE, 1], [TEST_HAMMER, 1], [TEST_BEAR, 2], [TEST_CAPTAIN, 1], [MOUNTAIN, 35]]), mono(FOREST)));
  let s = main(r.state);
  for (const n of ['Mountain', 'Mountain', 'Mountain', 'Test Bear', 'Test Blade']) s = place(s, 0, n);
  return s;
}

describe('equip', () => {
  it('attaches at sorcery speed and the host gets the static', () => {
    let s = withBearAndBlade();
    const bear = onField(s, 'Test Bear')[0]!;
    s = equip(s, 'Test Blade', bear);
    const blade = onField(s, 'Test Blade')[0]!;
    expect(s.objects[blade]!.attachedTo).toBe(bear);
    const v = objectView(s, bear);
    expect([v.power, v.toughness]).toEqual([4, 4]);
    expect(v.keywords).toContain('trample');
  });

  it('is not offered on another player\'s turn', () => {
    let s = withBearAndBlade();
    s = passUntil(s, (x) => x.turn.active === 1 && x.pending?.kind === 'priority' && x.pending.seat === 0);
    const blade = onField(s, 'Test Blade')[0]!;
    expect(priority(s).options.some((o) => o.kind === 'activate' && o.objectId === blade)).toBe(false);
  });

  it('an Equipment stays on the battlefield, unattached, when its creature dies', () => {
    let s = withBearAndBlade();
    const bear = onField(s, 'Test Bear')[0]!;
    s = equip(s, 'Test Blade', bear);
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: bear, to: 'graveyard' }).state;
    const blade = onField(s, 'Test Blade')[0]!;
    expect(s.objects[blade]!.attachedTo).toBeNull();
  });

  it('moving it to another creature takes the bonus with it', () => {
    let s = withBearAndBlade();
    s = place(place(s, 0, 'Test Bear'), 0, 'Mountain'); // equipping twice costs {4}
    const [a, b] = onField(s, 'Test Bear') as [number, number];
    s = equip(s, 'Test Blade', a);
    s = equip(s, 'Test Blade', b);
    expect(objectView(s, a).power).toBe(2);
    expect(objectView(s, b).power).toBe(4);
  });
});

describe("Cloud's shape", () => {
  it('attaches an Equipment on entering, draws per equipped attacker, and makes Treasures at power 7', () => {
    let s = withBearAndBlade();
    s = place(s, 0, 'Test Hammer');
    const bear = onField(s, 'Test Bear')[0]!;
    s = equip(s, 'Test Blade', bear);
    s = place(s, 0, 'Test Captain');
    const captain = onField(s, 'Test Captain')[0]!;
    const hammer = onField(s, 'Test Hammer')[0]!;
    const targets = s.pending as Extract<DecisionRequest, { kind: 'targets' }>;
    expect(targets.kind).toBe('targets');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: hammer }] }).state;
    s = resolve(s);
    expect(s.objects[hammer]!.attachedTo).toBe(captain);
    expect(objectView(s, captain).power).toBe(10);

    s = main(s, 0, true);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    const hand = s.zones[0]!.hand.length;
    s = decide(s, {
      kind: 'attackers',
      attackers: [
        { objectId: captain, defender: 1 },
        { objectId: bear, defender: 1 },
      ],
    }).state;
    s = resolve(s);
    expect(s.zones[0]!.hand.length).toBe(hand + 2);
    expect(onField(s, 'Treasure')).toHaveLength(2);
  });

  it('no Treasures below power 7, and only equipped attackers count', () => {
    let s = withBearAndBlade();
    s = place(s, 0, 'Test Captain'); // the Blade is attached by the ETB
    const captain = onField(s, 'Test Captain')[0]!;
    const blade = onField(s, 'Test Blade')[0]!;
    s = resolve(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: blade }] }).state);
    expect(objectView(s, captain).power).toBe(6);
    s = main(s, 0, true);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    const bear = onField(s, 'Test Bear')[0]!;
    const hand = s.zones[0]!.hand.length;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: captain, defender: 1 }, { objectId: bear, defender: 1 }] }).state;
    s = resolve(s);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(onField(s, 'Treasure')).toHaveLength(0);
  });
});
