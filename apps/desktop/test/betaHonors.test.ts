import { describe, expect, it } from 'vitest';
import { BETA_MILESTONES, betaProgress, sortedBetaMembers } from '../../../shared/betaHonors';

describe('beta recognition milestones', () => {
  it('advances only at the agreed thresholds and caps the medal at the final milestone', () => {
    expect(BETA_MILESTONES.map(m => m.days)).toEqual([1, 3, 7, 15, 30]);
    for (const [days, level, remaining] of [[0, 0, 1], [1, 0, 2], [2, 0, 1], [3, 1, 4], [6, 1, 1], [7, 2, 8], [14, 2, 1], [15, 3, 15], [29, 3, 1], [30, 4, 0], [100, 4, 0]]) {
      expect(betaProgress(days!)).toMatchObject({ level, remaining });
    }
    expect(betaProgress(30)).toMatchObject({ next: null, fraction: 1 });
  });

  it('shows progress within the current milestone, without penalizing missed days', () => {
    expect(betaProgress(11).fraction).toBe(0.5);
    expect(betaProgress(0).fraction).toBe(0);
    expect(betaProgress(Number.NaN).count).toBe(0);
  });

  it('thanks everyone alphabetically regardless of achievement level', () => {
    const members = [{ id: 'b', name: 'Leo', days: 30 }, { id: 'a', name: 'Di', days: 1 }, { id: 'c', name: 'Edu', days: 7 }];
    expect(sortedBetaMembers(members).map(m => m.name)).toEqual(['Di', 'Edu', 'Leo']);
    expect(members[0]!.name).toBe('Leo');
  });
});
