import { describe, expect, it } from 'vitest';
import { priorityCue } from '../src/ui/format';

describe('priorityCue', () => {
  const you = { seat: 0 as const, kind: 'priority' };
  const them = { seat: 1 as const, kind: 'priority' };
  const yoursAttack = { seat: 0 as const, kind: 'attackers' };
  const theirsTarget = { seat: 2 as const, kind: 'targets' };

  it('is null when nobody is deciding', () => {
    expect(priorityCue(null, 0, true)).toBeNull();
    expect(priorityCue(undefined, 0, true)).toBeNull();
  });

  it('tags the deciding seat, not view.turn.priority', () => {
    expect(priorityCue(you, 0, true)).toBe('priority');
    expect(priorityCue(you, 1, false)).toBeNull();
    expect(priorityCue(them, 1, false)).toBe('priority');
    expect(priorityCue(them, 0, true)).toBeNull();
  });

  it('says "yours" only on your bar for a non-priority decision', () => {
    expect(priorityCue(yoursAttack, 0, true)).toBe('yours');
    expect(priorityCue(yoursAttack, 1, false)).toBeNull();
    expect(priorityCue(theirsTarget, 2, false)).toBe('priority');
    expect(priorityCue(theirsTarget, 0, true)).toBeNull();
  });
});
