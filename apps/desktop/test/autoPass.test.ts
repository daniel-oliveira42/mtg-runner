import { describe, expect, it } from 'vitest';
import type { DecisionRequest, PriorityOption, Seat, Step } from '@mtg-runner/engine';
import { shouldAutoPass } from '../src/game/autoPass';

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
const open = { holdPriority: false };

describe('shouldAutoPass', () => {
  it('passes when the engine offers nothing but pass', () => {
    expect(shouldAutoPass(turn(0, 'upkeep'), 0, priority(0, 'upkeep', [PASS]), open)).toBe(true);
  });

  it('stops in your own main phase when there is something to do', () => {
    expect(shouldAutoPass(turn(0, 'main1'), 0, priority(0, 'main1', [PASS, CAST]), open)).toBe(false);
    expect(shouldAutoPass(turn(0, 'main2'), 0, priority(0, 'main2', [PASS, CAST]), open)).toBe(false);
  });

  it('passes through your own main phase when only pass is on offer', () => {
    expect(shouldAutoPass(turn(0, 'main1'), 0, priority(0, 'main1', [PASS]), open)).toBe(true);
  });

  it('stops whenever something is on the stack', () => {
    expect(shouldAutoPass(turn(1, 'main1'), 1, priority(0, 'main1', [PASS, CAST]), open)).toBe(false);
    expect(shouldAutoPass(turn(0, 'end'), 2, priority(0, 'end', [PASS, CAST]), open)).toBe(false);
  });

  it('passes outside your main phase while the stack is empty', () => {
    expect(shouldAutoPass(turn(0, 'end'), 0, priority(0, 'end', [PASS, CAST]), open)).toBe(true);
    expect(shouldAutoPass(turn(1, 'declareBlockers'), 0, priority(0, 'declareBlockers', [PASS, CAST]), open)).toBe(true);
  });

  it('never auto-answers a decision that is not priority', () => {
    const attackers: DecisionRequest = {
      id: 2,
      seat: 0,
      kind: 'attackers',
      candidates: [{ objectId: 3, name: 'Test Raider', defenders: [1] }],
    };
    expect(shouldAutoPass(turn(0, 'declareAttackers'), 0, attackers, open)).toBe(false);
  });

  it('holdPriority stops everywhere, even in the empty windows', () => {
    const held = { holdPriority: true };
    expect(shouldAutoPass(turn(0, 'upkeep'), 0, priority(0, 'upkeep', [PASS]), held)).toBe(false);
    expect(shouldAutoPass(turn(1, 'draw'), 0, priority(0, 'draw', [PASS]), held)).toBe(false);
  });
});
