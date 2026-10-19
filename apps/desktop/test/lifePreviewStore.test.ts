import { describe, expect, it, vi } from 'vitest';
import { LifePreviewStore } from '../src/ui/lifePreviewStore';

describe('life preview subscriptions', () => {
  it('updates the score independently and only notifies when its value changes', () => {
    const store = new LifePreviewStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.set(0, 39);
    store.set(0, 39);
    store.set(1, 30);
    expect(store.get(0)).toBe(39);
    expect(store.get(1)).toBe(30);
    expect(listener).toHaveBeenCalledTimes(2);
    store.clear();
    expect(store.get(0)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    store.set(0, 37);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
