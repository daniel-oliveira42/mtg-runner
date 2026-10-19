import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIFE_DEBOUNCE_MS as D, LifeBurst } from '../src/ui/lifeBurst';

afterEach(() => vi.useRealTimers());

describe('life click accumulation', () => {
  it('shows three rapid losses immediately and sends one delta', () => {
    vi.useFakeTimers();
    const send = vi.fn(); const show = vi.fn();
    const burst = new LifeBurst(send, show);
    burst.click(-1, 40); burst.click(-1, 40); burst.click(-1, 40);
    expect(show.mock.calls.map(([n]) => n)).toEqual([39, 38, 37]);
    vi.advanceTimersByTime(D - 1); expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); expect(send).toHaveBeenCalledTimes(1); expect(send).toHaveBeenCalledWith(-3, expect.stringMatching(/^life-/));
  });

  it('restarts the wait on every press, so a slow burst still sends once', () => {
    vi.useFakeTimers();
    const send = vi.fn(); const show = vi.fn();
    const burst = new LifeBurst(send, show);
    for (let i = 0; i < 6; i++) { burst.click(-1, 40); vi.advanceTimersByTime(D - 50); }
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(-6, expect.stringMatching(/^life-/));
    expect(show).toHaveBeenLastCalledWith(34);
  });

  it('sends nothing and drops the preview when the presses cancel out', () => {
    vi.useFakeTimers();
    const send = vi.fn(); const show = vi.fn();
    const burst = new LifeBurst(send, show);
    burst.click(-1, 40); burst.click(1, 40);
    vi.advanceTimersByTime(D);
    expect(send).not.toHaveBeenCalled();
    expect(burst.preview).toBeNull();
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it('combines alternating clicks and keeps each player independent', () => {
    vi.useFakeTimers();
    const a = vi.fn(); const b = vi.fn();
    const first = new LifeBurst(a, vi.fn()); const second = new LifeBurst(b, vi.fn());
    first.click(-5, 40); first.click(1, 40); second.click(5, 30);
    vi.advanceTimersByTime(D);
    expect(a).toHaveBeenCalledTimes(1); expect(a).toHaveBeenCalledWith(-4, expect.stringMatching(/^life-/));
    expect(b).toHaveBeenCalledTimes(1); expect(b).toHaveBeenCalledWith(5, expect.stringMatching(/^life-/));
  });

  it('holds the optimistic total through delayed host steps and the animation queue', () => {
    vi.useFakeTimers();
    const send = vi.fn(); const show = vi.fn();
    const burst = new LifeBurst(send, show);
    burst.click(-1, 40); burst.click(-1, 40); burst.click(-1, 40);
    vi.advanceTimersByTime(D);
    const id = send.mock.calls[0]![1] as string;
    burst.reconcile(39); burst.reconcile(38); burst.reconcile(37);
    expect(burst.preview).toBe(37);
    burst.confirm(id, true, 37);
    burst.settle(39, 37, false);
    burst.settle(37, 37, false);
    expect(burst.preview).toBe(37);
    burst.settle(37, 37, true);
    expect(burst.preview).toBeNull();
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it('rebases a confirmed click on simultaneous remote life and clears on failure', () => {
    vi.useFakeTimers();
    const send = vi.fn(); const burst = new LifeBurst(send, vi.fn());
    burst.click(-1, 40); vi.advanceTimersByTime(D);
    burst.reconcile(42); // remote +2, before our own action reaches the host
    burst.confirm(send.mock.calls[0]![1], true, 41);
    expect(burst.preview).toBe(41);
    burst.click(-1, 41); vi.advanceTimersByTime(D);
    burst.confirm(send.mock.calls[1]![1], false);
    expect(burst.preview).toBeNull();
  });

  it('tracks typed totals and discards them on a host error or reset', () => {
    const show = vi.fn(); const burst = new LifeBurst(vi.fn(), show);
    const id = burst.set(-4);
    expect(burst.preview).toBe(-4);
    burst.confirm(id, true, -4);
    burst.settle(-4, -4, true);
    expect(burst.preview).toBeNull();
    const failed = burst.set(9);
    burst.confirm(failed, false);
    expect(burst.preview).toBeNull();
    burst.click(-1, 40);
    burst.cancel(); // undo, restart and reconnect all use this path
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it('rebases unflushed clicks on a remote change and cancels on reset', () => {
    vi.useFakeTimers();
    const send = vi.fn(); const show = vi.fn();
    const burst = new LifeBurst(send, show);
    burst.click(-1, 40);
    burst.reconcile(42);
    expect(show).toHaveBeenLastCalledWith(41);
    burst.cancel(); vi.runAllTimers();
    expect(send).not.toHaveBeenCalled();
    expect(show).toHaveBeenLastCalledWith(null);
  });
});
