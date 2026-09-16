import { describe, expect, it } from 'vitest';
import type { DecisionRequest, PriorityOption, Seat, Step } from '@mtg-runner/engine';
import { DEFAULT_YIELD, canArmPassTurn, phaseOf, shouldAutoPass, type YieldPolicy } from '../src/game/autoPass';

const PASS: PriorityOption = { kind: 'pass' };
const CAST: PriorityOption = {
  kind: 'cast',
  objectId: 7,
  name: 'Test Bolt',
  scripted: true,
  fromZone: 'hand',
  manaValue: 1,
  x: 0,
  permanent: false,
  needsTargets: true,
};

const priority = (seat: Seat, step: Step, options: PriorityOption[]): DecisionRequest => ({
  id: 1,
  seat,
  kind: 'priority',
  step,
  options,
});

const turn = (active: Seat, step: Step) => ({ active, step });
const open: YieldPolicy = DEFAULT_YIELD;

describe('phaseOf', () => {
  it('groups every combat step under combat', () => {
    expect(phaseOf('beginCombat')).toBe('combat');
    expect(phaseOf('declareAttackers')).toBe('combat');
    expect(phaseOf('combatDamage')).toBe('combat');
    expect(phaseOf('endCombat')).toBe('combat');
  });
});

describe('shouldAutoPass', () => {
  it('passes when the engine offers nothing but pass', () => {
    expect(shouldAutoPass(turn(0, 'upkeep'), null, priority(0, 'upkeep', [PASS]), open)).toBe(true);
  });

  it('flies through combat when only pass is on offer', () => {
    expect(shouldAutoPass(turn(1, 'declareBlockers'), null, priority(0, 'declareBlockers', [PASS]), open)).toBe(true);
    expect(shouldAutoPass(turn(0, 'beginCombat'), null, priority(0, 'beginCombat', [PASS, CAST]), open)).toBe(true);
  });

  it('stops in your own end step even when only pass is on offer', () => {
    expect(shouldAutoPass(turn(0, 'end'), null, priority(0, 'end', [PASS]), open)).toBe(false);
  });

  it('still yields an empty end step on another seat\'s turn', () => {
    expect(shouldAutoPass(turn(1, 'end'), null, priority(0, 'end', [PASS]), open)).toBe(true);
  });

  it('stops in your own main phase when there is something to do', () => {
    expect(shouldAutoPass(turn(0, 'main1'), null, priority(0, 'main1', [PASS, CAST]), open)).toBe(false);
    expect(shouldAutoPass(turn(0, 'main2'), null, priority(0, 'main2', [PASS, CAST]), open)).toBe(false);
  });

  it('stops in your own main phase even when only pass is on offer', () => {
    expect(shouldAutoPass(turn(0, 'main1'), null, priority(0, 'main1', [PASS]), open)).toBe(false);
    expect(shouldAutoPass(turn(0, 'main2'), null, priority(0, 'main2', [PASS]), open)).toBe(false);
  });

  it('ADR-045: yields through a non-empty stack on another seat\'s turn by default', () => {
    expect(shouldAutoPass(turn(1, 'main1'), 1, priority(0, 'main1', [PASS, CAST]), open)).toBe(true);
    expect(shouldAutoPass(turn(1, 'declareBlockers'), 1, priority(0, 'declareBlockers', [PASS]), open)).toBe(true);
  });

  it('yields through your own spell — responding to yourself needs hold priority', () => {
    expect(shouldAutoPass(turn(0, 'main1'), 0, priority(0, 'main1', [PASS, CAST]), open)).toBe(true);
    expect(shouldAutoPass(turn(0, 'end'), 0, priority(0, 'end', [PASS, CAST]), open)).toBe(true);
  });

  it('still stops when an opponent\'s spell is on the stack during your turn', () => {
    expect(shouldAutoPass(turn(0, 'main1'), 1, priority(0, 'main1', [PASS, CAST]), open)).toBe(false);
    expect(shouldAutoPass(turn(0, 'end'), 2, priority(0, 'end', [PASS, CAST]), open)).toBe(false);
  });

  it('fullControl (segurar prioridade) stops on your own spell too', () => {
    const held: YieldPolicy = { ...DEFAULT_YIELD, fullControl: true };
    expect(shouldAutoPass(turn(0, 'main1'), 0, priority(0, 'main1', [PASS, CAST]), held)).toBe(false);
  });

  it('ADR-045: yieldOthers:false opts back into stopping on another seat\'s stack', () => {
    const noYield: YieldPolicy = { ...DEFAULT_YIELD, yieldOthers: false };
    expect(shouldAutoPass(turn(1, 'main1'), 1, priority(0, 'main1', [PASS, CAST]), noYield)).toBe(false);
  });

  it('yieldOthers:false still yields through your own spell', () => {
    const noYield: YieldPolicy = { ...DEFAULT_YIELD, yieldOthers: false };
    expect(shouldAutoPass(turn(1, 'main1'), 0, priority(0, 'main1', [PASS, CAST]), noYield)).toBe(true);
  });

  it('ADR-045: holdOnce forces a real decision at the next priority window, any phase or stack', () => {
    const held: YieldPolicy = { ...DEFAULT_YIELD, holdOnce: true };
    expect(shouldAutoPass(turn(0, 'upkeep'), null, priority(0, 'upkeep', [PASS]), held)).toBe(false);
    expect(shouldAutoPass(turn(1, 'main1'), 1, priority(0, 'main1', [PASS, CAST]), held)).toBe(false);
  });

  it('still flies through upkeep and draw with an instant on offer', () => {
    expect(shouldAutoPass(turn(1, 'upkeep'), null, priority(0, 'upkeep', [PASS, CAST]), open)).toBe(true);
    expect(shouldAutoPass(turn(0, 'draw'), null, priority(0, 'draw', [PASS, CAST]), open)).toBe(true);
  });

  it('stops on a phase the seat marked, Instant or not', () => {
    const endStop: YieldPolicy = { ...DEFAULT_YIELD, stops: new Set(['end']) };
    expect(shouldAutoPass(turn(1, 'end'), null, priority(0, 'end', [PASS]), endStop)).toBe(false);
    const combatStop: YieldPolicy = { ...DEFAULT_YIELD, stops: new Set(['combat']) };
    expect(shouldAutoPass(turn(0, 'declareBlockers'), null, priority(0, 'declareBlockers', [PASS]), combatStop)).toBe(false);
  });

  it('ADR-045: passTurn flies own main 2 with plays, and through its own stack too — F6 means truly done this cycle', () => {
    const f6: YieldPolicy = { ...DEFAULT_YIELD, passTurn: true };
    expect(shouldAutoPass(turn(0, 'main2'), null, priority(0, 'main2', [PASS, CAST]), f6)).toBe(true);
    expect(shouldAutoPass(turn(0, 'end'), null, priority(0, 'end', [PASS]), f6)).toBe(true);
    expect(shouldAutoPass(turn(0, 'end'), 0, priority(0, 'end', [PASS, CAST]), f6)).toBe(true);
  });

  it('passTurn skips opted-in phase stops', () => {
    const f6: YieldPolicy = { ...DEFAULT_YIELD, passTurn: true, stops: new Set(['end']) };
    expect(shouldAutoPass(turn(1, 'end'), null, priority(0, 'end', [PASS]), f6)).toBe(true);
  });

  it('passTurn overrides fullControl and holdOnce — F6 means done this cycle', () => {
    const held: YieldPolicy = { ...DEFAULT_YIELD, passTurn: true, fullControl: true, holdOnce: true };
    expect(shouldAutoPass(turn(0, 'main1'), null, priority(0, 'main1', [PASS, CAST]), held)).toBe(true);
    expect(shouldAutoPass(turn(0, 'upkeep'), 1, priority(0, 'upkeep', [PASS]), held)).toBe(true);
  });

  it('never auto-answers a decision that is not priority', () => {
    const attackers: DecisionRequest = {
      id: 2,
      seat: 0,
      kind: 'attackers',
      candidates: [{ objectId: 3, name: 'Test Raider', defenders: [1] }],
      planeswalkers: [],
    };
    expect(shouldAutoPass(turn(0, 'declareAttackers'), null, attackers, open)).toBe(false);
  });

  it('fullControl stops everywhere, even in the empty windows', () => {
    const held: YieldPolicy = { ...DEFAULT_YIELD, fullControl: true };
    expect(shouldAutoPass(turn(0, 'upkeep'), null, priority(0, 'upkeep', [PASS]), held)).toBe(false);
    expect(shouldAutoPass(turn(1, 'draw'), null, priority(0, 'draw', [PASS]), held)).toBe(false);
  });
});

describe('canArmPassTurn', () => {
  it('needs a priority window this seat is actually holding', () => {
    expect(canArmPassTurn(priority(0, 'main1', [PASS, CAST]), 0)).toBe(true);
  });

  it('refuses while the animation queue still has steps to play', () => {
    // `snapshot.pending` is released only on drain, and the host runs ahead of
    // it — arming against a window you cannot see yet stamped F6 onto a turn
    // that had not begun on screen and auto-passed all of it.
    expect(canArmPassTurn(null, 0)).toBe(false);
  });

  it('refuses another seat’s window and any non-priority decision', () => {
    expect(canArmPassTurn(priority(1, 'main1', [PASS]), 0)).toBe(false);
    expect(canArmPassTurn({ seat: 0, kind: 'mulligan' }, 0)).toBe(false);
  });
});
