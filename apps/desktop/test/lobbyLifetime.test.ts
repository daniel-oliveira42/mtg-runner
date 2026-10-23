import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LobbyLifetime } from '../src/game/lobbyLifetime';

describe('lobby terminal expiration', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each(['socket', 'http'] as const)('cancels polling and queued retries after %s expiration', (source) => {
    const expired = vi.fn();
    const retry = vi.fn();
    const poll = vi.fn();
    const lifetime = new LobbyLifetime(expired);
    lifetime.scheduleRetry(retry, 1500);
    lifetime.startPolling(poll, 5000);
    if (source === 'socket') expect(lifetime.retryClose(1001, 'room expired')).toBe(false);
    else expect(lifetime.acceptStatus(404)).toBe(false);
    expect(lifetime.expired).toBe(true);
    expect(expired).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    // Late requests/events and user actions cannot restart work on the dead room.
    expect(lifetime.acceptStatus(200)).toBe(false);
    expect(lifetime.retryClose(1006, '')).toBe(false);
    lifetime.scheduleRetry(retry, 1500);
    lifetime.startPolling(poll, 5000);
    lifetime.acceptStatus(404);
    vi.advanceTimersByTime(60_000);
    expect(retry).not.toHaveBeenCalled();
    expect(poll).not.toHaveBeenCalled();
    expect(expired).toHaveBeenCalledOnce();
  });

  it('keeps reconnection on transient failures and cancels work on navigation', () => {
    const expired = vi.fn();
    const retry = vi.fn();
    const poll = vi.fn();
    const lifetime = new LobbyLifetime(expired);
    expect(lifetime.retryClose(1006, '')).toBe(true);
    expect(lifetime.acceptStatus(503)).toBe(true);
    lifetime.scheduleRetry(retry, 1500);
    lifetime.startPolling(poll, 5000);
    vi.advanceTimersByTime(5000);
    expect(retry).toHaveBeenCalledOnce();
    expect(poll).toHaveBeenCalledOnce();
    lifetime.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(lifetime.retryClose(4409, 'replaced')).toBe(false);
    expect(expired).not.toHaveBeenCalled();
  });

  it('skips polling while the tab is hidden and picks it up when it shows again', () => {
    const poll = vi.fn();
    let hidden = true;
    const lifetime = new LobbyLifetime(vi.fn());
    lifetime.startPolling(poll, 5000, () => hidden);
    vi.advanceTimersByTime(60 * 60_000);
    expect(poll).not.toHaveBeenCalled();
    hidden = false;
    vi.advanceTimersByTime(5000);
    expect(poll).toHaveBeenCalledOnce();
    lifetime.stop();
  });
});
