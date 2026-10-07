import { describe, expect, it } from 'vitest';
import type { ArrangeDestination } from '@mtg-runner/engine';
import { initialLanes, laneOf, moveTo, nudge, placements, reconcile } from '../src/ui/arrangeLanes';

const scry: ArrangeDestination[] = ['top', 'bottom'];

describe('arrangeLanes', () => {
  it('starts every card on top, in library order', () => {
    expect(initialLanes([3, 1, 2], scry)).toEqual({ top: [3, 1, 2], bottom: [] });
  });

  it('starts in the first lane when top is not offered', () => {
    expect(initialLanes([1, 2], ['graveyard', 'exile'])).toEqual({ graveyard: [1, 2], exile: [] });
  });

  it('moves a card to the end of another lane and back', () => {
    let l = initialLanes([1, 2, 3], scry);
    l = moveTo(l, 1, 'bottom');
    l = moveTo(l, 3, 'bottom');
    expect(l).toEqual({ top: [2], bottom: [1, 3] });
    expect(laneOf(l, 3)).toBe('bottom');
    expect(moveTo(l, 1, 'top')).toEqual({ top: [2, 1], bottom: [3] });
  });

  it('nudges inside a lane and stops at the ends', () => {
    const l = initialLanes([1, 2, 3], scry);
    expect(nudge(l, 2, -1).top).toEqual([2, 1, 3]);
    expect(nudge(l, 1, -1)).toBe(l);
    expect(nudge(l, 3, 1)).toBe(l);
  });

  it('sends placements lane by lane in the order offered, each lane in its own order', () => {
    const l = { top: [2], bottom: [1, 3], graveyard: [4] };
    expect(placements(l, ['top', 'bottom', 'graveyard'])).toEqual([
      { objectId: 2, to: 'top' },
      { objectId: 1, to: 'bottom' },
      { objectId: 3, to: 'bottom' },
      { objectId: 4, to: 'graveyard' },
    ]);
  });

  it('keeps the arrangement when the same look is re-asked, dropping and adding cards', () => {
    const l = { top: [2], bottom: [1, 3] };
    expect(reconcile(l, [1, 2, 3], scry)).toEqual(l);
    expect(reconcile(l, [1, 2, 5], scry)).toEqual({ top: [2, 5], bottom: [1] });
  });
});
