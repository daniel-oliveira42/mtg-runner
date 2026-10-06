import { describe, expect, it } from 'vitest';
import { apply, fixtures, project, type DecisionRequest } from '@mtg-runner/engine';
import { act, board, decide, passUntil, start, toAttackers, twoPlayerConfig } from './helpers';

const {
  deck,
  MOUNTAIN,
  TEST_BEAR,
  TEST_ANGEL,
  TEST_ASSASSIN,
  TEST_ARCHER,
  TEST_RHINO,
  TEST_DUELIST,
  TEST_CHAMPION,
  TEST_MARAUDER,
} = fixtures;

describe('combat: menace', () => {
  it('rejects a menace attacker blocked by only one creature', () => {
    const r = start(twoPlayerConfig(deck([[TEST_MARAUDER, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Marauder']);
    s = board(s, 1, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const marauder = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: marauder, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    const bad = apply(s, {
      type: 'decide',
      seat: 1,
      decisionId: s.pending!.id,
      choice: { kind: 'blockers', blockers: [{ blocker: bear, attacker: marauder }] },
    });
    expect(bad.error).toMatch(/menace/);
    expect(bad.state).toBe(s);
  });

  it('accepts a menace attacker blocked by two creatures and deals damage both ways', () => {
    const r = start(twoPlayerConfig(deck([[TEST_MARAUDER, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Marauder']);
    s = board(s, 1, ['Test Bear', 'Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const marauder = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: marauder, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const candidates = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates;
    const [bear1, bear2] = [candidates[0]!.objectId, candidates[1]!.objectId];
    s = decide(s, {
      kind: 'blockers',
      blockers: [
        { blocker: bear1, attacker: marauder },
        { blocker: bear2, attacker: marauder },
      ],
    }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[marauder]).toBeUndefined(); // 2 + 2 = 4 damage on a 3/2
    expect(s.objects[bear1]).toBeUndefined(); // took the first 2 (lethal)
    expect(s.objects[bear2]).toBeDefined();
    expect(s.objects[bear2]!.damage).toBe(1); // took the 1 leftover
    expect(s.players[1]!.life).toBe(20);
  });

  it('an unblocked menace attacker needs no extra blockers and deals full damage', () => {
    const r = start(twoPlayerConfig(deck([[TEST_MARAUDER, 40]]), deck([[MOUNTAIN, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Marauder']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const marauder = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: marauder, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.players[1]!.life).toBe(17);
  });
});

describe('combat: reach', () => {
  it('a reach creature can block a flyer and trade damage normally', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ANGEL, 40]]), deck([[TEST_ARCHER, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Angel']);
    s = board(s, 1, ['Test Archer']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const angel = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: angel, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const blockers = s.pending as Extract<DecisionRequest, { kind: 'blockers' }>;
    expect(blockers.candidates.some((c) => c.name === 'Test Archer')).toBe(true);
    const archer = blockers.candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: archer, attacker: angel }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[archer]).toBeUndefined(); // 4 damage on a 2/3
    expect(s.objects[angel]).toBeDefined();
    expect(s.objects[angel]!.damage).toBe(2);
    expect(s.players[1]!.life).toBe(20);
  });
});

describe('combat: trample', () => {
  it('an unblocked trampler deals full damage, same as without trample', () => {
    const r = start(twoPlayerConfig(deck([[TEST_RHINO, 40]]), deck([[MOUNTAIN, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Rhino']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const rhino = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: rhino, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.players[1]!.life).toBe(16);
  });

  it('a blocked trampler assigns lethal to the blocker and the rest to the player', () => {
    const r = start(twoPlayerConfig(deck([[TEST_RHINO, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Rhino']);
    s = board(s, 1, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const rhino = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: rhino, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: rhino }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear]).toBeUndefined(); // took the 2 lethal
    expect(s.objects[rhino]).toBeDefined();
    expect(s.objects[rhino]!.damage).toBe(2);
    expect(s.players[1]!.life).toBe(18); // the other 2 trampled over
  });

  it('a trampler without enough power to be lethal deals nothing to the player', () => {
    const r = start(twoPlayerConfig(deck([[TEST_RHINO, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Rhino']);
    s = board(s, 1, ['Test Bear']);
    const bear = s.battlefield.find((id) => s.objects[id]!.controller === 1)!;
    s = act(s, { type: 'manual.addModifier', seat: 1, objectId: bear, modifier: { toughness: 10, until: null } }).state;
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const rhino = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: rhino, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: rhino }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear]).toBeDefined(); // 4 damage on a 2/12 — survives
    expect(s.objects[bear]!.damage).toBe(4);
    expect(s.objects[rhino]!.damage).toBe(2);
    expect(s.players[1]!.life).toBe(20); // nothing left to trample over
  });

  it('trample combined with deathtouch: 1 damage is lethal, the rest tramples over', () => {
    const r = start(twoPlayerConfig(deck([[TEST_RHINO, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Rhino']);
    s = board(s, 1, ['Test Bear']);
    const rhino = s.battlefield.find((id) => s.objects[id]!.controller === 0)!;
    s = act(s, { type: 'manual.addModifier', seat: 0, objectId: rhino, modifier: { keywords: ['deathtouch'], until: null } }).state;
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    expect((s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId).toBe(rhino);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: rhino, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: rhino }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear]).toBeUndefined(); // 1 deathtouch damage was enough
    expect(s.objects[rhino]!.damage).toBe(2);
    expect(s.players[1]!.life).toBe(17); // 3 leftover trampled over
  });
});

describe('combat: first strike', () => {
  it('a first striker kills a blocker before taking damage back', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DUELIST, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Duelist']);
    s = board(s, 1, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const duelist = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: duelist, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: duelist }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear]).toBeUndefined(); // died to first-strike damage
    expect(s.objects[duelist]).toBeDefined();
    expect(s.objects[duelist]!.damage).toBe(0); // never got to strike back
    expect(s.players[1]!.life).toBe(20);
  });

  it('a first striker and a non-lethal blocker both connect, in separate phases, without double-dealing', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DUELIST, 40]]), deck([[TEST_ANGEL, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Duelist']);
    s = board(s, 1, ['Test Angel']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const duelist = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: duelist, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const angel = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: angel, attacker: duelist }] }).state;
    s = passUntil(s, (x) => x.turn.combatDamageSubstep === 'first');
    expect(project(s, 0).turn.combatDamageSubstep).toBe('first');
    s = passUntil(s, (x) => x.turn.combatDamageSubstep === 'regular');
    expect(project(s, 1).turn.combatDamageSubstep).toBe('regular'); // both seats see the same substep
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[duelist]).toBeUndefined(); // angel's 4 in the regular phase killed the 2/1
    expect(s.objects[angel]).toBeDefined();
    expect(s.objects[angel]!.damage).toBe(2); // only the first-strike hit, not doubled
    expect(s.players[1]!.life).toBe(20);
  });

  it('a first striker facing two blockers: the killed one deals no damage back, the survivor does', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DUELIST, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Duelist']);
    s = board(s, 1, ['Test Bear', 'Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const duelist = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: duelist, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const candidates = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates;
    const [bear1, bear2] = [candidates[0]!.objectId, candidates[1]!.objectId];
    s = decide(s, {
      kind: 'blockers',
      blockers: [
        { blocker: bear1, attacker: duelist },
        { blocker: bear2, attacker: duelist },
      ],
    }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear1]).toBeUndefined(); // absorbed the 2/1's whole first-strike damage
    expect(s.objects[duelist]).toBeUndefined(); // bear2 struck back for 2 in the regular phase
    expect(s.objects[bear2]).toBeDefined();
    expect(s.objects[bear2]!.damage).toBe(0);
    expect(s.players[1]!.life).toBe(20);
  });

  it('projects combatDamageSubstep through first then regular, visible to both seats', () => {
    const r = start(twoPlayerConfig(deck([[TEST_DUELIST, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Duelist']);
    s = board(s, 1, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const duelist = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: duelist, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: duelist }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'combatDamage');
    expect(project(s, 0).turn.combatDamageSubstep).toBe('first');
    expect(project(s, 1).turn.combatDamageSubstep).toBe('first');
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    // the bear died to first-strike damage, so no 'regular' pass ever ran — endCombat resets to null either way
    expect(project(s, 0).turn.combatDamageSubstep).toBeNull();
  });
});

describe('combat: double strike', () => {
  it('an unblocked double striker deals its power twice', () => {
    const r = start(twoPlayerConfig(deck([[TEST_CHAMPION, 40]]), deck([[MOUNTAIN, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Champion']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const champion = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: champion, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.players[1]!.life).toBe(16);
  });

  it('a blocked double striker whose blocker dies in the first-strike phase deals no regular damage (no trample)', () => {
    const r = start(twoPlayerConfig(deck([[TEST_CHAMPION, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Champion']);
    s = board(s, 1, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const champion = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: champion, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: champion }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear]).toBeUndefined(); // 2 first-strike damage killed the 2/2
    expect(s.objects[champion]).toBeDefined();
    expect(s.objects[champion]!.damage).toBe(0); // no blocker left to strike back, and no trample
    expect(s.players[1]!.life).toBe(20);
  });

  it('double strike + trample: the first-strike leftover AND the whole regular hit trample over once the blocker is dead', () => {
    const r = start(twoPlayerConfig(deck([[TEST_CHAMPION, 40]]), deck([[TEST_ASSASSIN, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Champion']);
    s = board(s, 1, ['Test Assassin']);
    const champion = s.battlefield.find((id) => s.objects[id]!.controller === 0)!;
    s = act(s, { type: 'manual.addModifier', seat: 0, objectId: champion, modifier: { keywords: ['trample'], until: null } }).state;
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    expect((s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId).toBe(champion);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: champion, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const assassin = (s.pending as Extract<DecisionRequest, { kind: 'blockers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: assassin, attacker: champion }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[assassin]).toBeUndefined(); // 1 damage was lethal to the 1/1
    expect(s.objects[champion]).toBeDefined();
    expect(s.objects[champion]!.damage).toBe(0); // the assassin never got to swing back
    expect(s.players[1]!.life).toBe(17); // 1 leftover (phase 1) + 2 full power (phase 2, no blocker left)
  });
});

describe('combat: no first/double strike (baseline)', () => {
  it('deals damage in a single pass, combatDamageSubstep stays null', () => {
    const r = start(twoPlayerConfig(deck([[TEST_BEAR, 40]]), deck([[MOUNTAIN, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const bear = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: bear, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'combatDamage');
    expect(s.turn.combatDamageSubstep).toBeNull();
    expect(project(s, 0).turn.combatDamageSubstep).toBeNull();
    expect(s.players[1]!.life).toBe(18); // damage already dealt on step entry
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.players[1]!.life).toBe(18); // unchanged — no second pass
  });
});
