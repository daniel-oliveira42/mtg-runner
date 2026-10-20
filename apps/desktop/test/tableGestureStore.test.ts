import { describe, expect, it, vi } from 'vitest';
import { TableGestureStore } from '../src/ui/tableGestureStore';
import type { TableGesture } from '../src/ui/useTableGestures';
import { zoneDrop } from '../src/ui/tableGestures';

describe('table gesture subscriptions', () => {
  const transfer = (): Extract<TableGesture, { kind: 'transfer' }> => ({ kind: 'transfer', sources: [1], x: 10, y: 20, width: 50, height: 70, drop: null });

  it('coordinates update overlays without notifying the board', () => {
    const store = new TableGestureStore();
    const overlay = vi.fn(), board = vi.fn();
    store.subscribe(overlay);
    store.subscribeBoard(board);
    const first = transfer();
    store.set(first);
    const semantic = store.getBoardSnapshot();
    for (let x = 11; x < 71; x++) store.set({ ...first, x });
    expect(overlay).toHaveBeenCalledTimes(61);
    expect(board).toHaveBeenCalledTimes(1);
    expect(store.getBoardSnapshot()).toBe(semantic);
    store.set(null);
    expect(board).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toBeNull();
  });

  it('notifies the board when the drop changes, but not for an equivalent drop', () => {
    const store = new TableGestureStore(), board = vi.fn();
    store.subscribeBoard(board);
    const first = transfer();
    store.set(first);
    store.set({ ...first, drop: { kind: 'zone', drop: zoneDrop('hand')! } });
    store.set({ ...first, x: 99, drop: { kind: 'zone', drop: { ...zoneDrop('hand')! } } });
    expect(board).toHaveBeenCalledTimes(2);
    store.set({ ...first, drop: { kind: 'attach', host: 5 } });
    expect(board).toHaveBeenCalledTimes(3);
  });

  it('keeps aiming coordinates and targets out of the board subscription', () => {
    const store = new TableGestureStore(), board = vi.fn();
    const unsubscribe = store.subscribeBoard(board);
    const sources = [1];
    store.set({ kind: 'attach', sources, x: 1, y: 2, host: null });
    store.set({ kind: 'attach', sources, x: 9, y: 4, host: 8 });
    expect(board).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.set(null);
    expect(board).toHaveBeenCalledTimes(1);
  });
});
