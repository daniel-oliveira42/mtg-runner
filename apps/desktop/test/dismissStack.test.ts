import { describe, expect, it } from 'vitest';
import { createDismissStack } from '../src/ui/dismissStack';

describe('dismissStack', () => {
  it('dismisses only the newest layer', () => {
    const s = createDismissStack();
    const closed: string[] = [];
    s.push(() => closed.push('sheet'));
    s.push(() => closed.push('menu'));
    expect(s.dismissTop()).toBe(true);
    expect(closed).toEqual(['menu']);
  });

  it('reports nothing open once every layer is gone', () => {
    const s = createDismissStack();
    const a = s.push(() => {});
    const b = s.push(() => {});
    s.remove(b);
    s.remove(a);
    expect(s.size()).toBe(0);
    expect(s.dismissTop()).toBe(false);
  });

  it('removing a lower layer keeps the top one on top', () => {
    const s = createDismissStack();
    const closed: string[] = [];
    const low = s.push(() => closed.push('dialog'));
    s.push(() => closed.push('popover'));
    s.remove(low);
    s.dismissTop();
    expect(closed).toEqual(['popover']);
  });

  it('update swaps the handler without reordering', () => {
    const s = createDismissStack();
    const closed: string[] = [];
    const low = s.push(() => closed.push('old'));
    s.push(() => closed.push('top'));
    s.update(low, () => closed.push('new'));
    s.dismissTop();
    expect(closed).toEqual(['top']);
  });
});
