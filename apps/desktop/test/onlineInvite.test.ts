import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildClientInvite, forgetClaimedSeat, loadClaimedSeat, loadSavedSeat, parseOnlineInvite, saveClaimedSeat } from '../src/game/onlineInvite';

describe('parseOnlineInvite', () => {
  it('reads a client lobby link with optional seat', () => {
    expect(parseOnlineInvite('https://mesa.example/?room=abc&lobby=tok')).toEqual({
      kind: 'lobby',
      roomId: 'abc',
      lobby: 'tok',
    });
    expect(parseOnlineInvite('https://mesa.example/?room=abc&lobby=tok&seat=2')).toEqual({
      kind: 'lobby',
      roomId: 'abc',
      lobby: 'tok',
      seat: 2,
    });
  });

  it('reads an edge lobby URL', () => {
    expect(parseOnlineInvite('https://edge.example/rooms/rr?lobby=secret')).toEqual({
      kind: 'lobby',
      roomId: 'rr',
      lobby: 'secret',
    });
  });

  it('reads a post-start seat WebSocket URL', () => {
    const parsed = parseOnlineInvite('wss://edge.example/rooms/rr?seat=1&token=seat-tok');
    expect(parsed).toEqual({
      kind: 'seat',
      url: 'wss://edge.example/rooms/rr?seat=1&token=seat-tok',
      seat: 1,
    });
  });

  it('builds a shareable client invite', () => {
    expect(buildClientInvite('https://mesa.example', '/', 'abc', 'tok')).toBe(
      'https://mesa.example/?room=abc&lobby=tok',
    );
    expect(buildClientInvite('https://mesa.example', '/', 'abc', 'tok', 3)).toBe(
      'https://mesa.example/?room=abc&lobby=tok&seat=3',
    );
  });
});

function storage() {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe('saved seats', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const seat = { seat: 2 as const, token: 'tok', url: 'wss://edge.example/rooms/r1?seat=2&token=tok' };

  it('keeps the tab seat in session storage and the browser seat in local storage', () => {
    vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('localStorage', storage());
    saveClaimedSeat('r1', seat);
    expect(loadClaimedSeat('r1')).toEqual(seat);
    expect(loadSavedSeat('r1')).toEqual(seat);

    // a new tab: its own session storage is empty, the browser still remembers
    vi.stubGlobal('sessionStorage', storage());
    expect(loadClaimedSeat('r1')).toBeNull();
    expect(loadSavedSeat('r1')).toEqual(seat);

    forgetClaimedSeat('r1');
    expect(loadSavedSeat('r1')).toBeNull();
  });

  it('sweeps saved seats of rooms long gone on the next save', () => {
    vi.useFakeTimers({ now: 0 });
    vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('localStorage', storage());
    saveClaimedSeat('old', seat);
    vi.setSystemTime(4 * 24 * 60 * 60 * 1000);
    saveClaimedSeat('new', seat);
    expect(loadSavedSeat('old')).toBeNull();
    expect(loadSavedSeat('new')).toEqual(seat);
  });

  it('works without storage at all', () => {
    const blocked = { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } };
    vi.stubGlobal('sessionStorage', blocked);
    vi.stubGlobal('localStorage', blocked);
    expect(() => saveClaimedSeat('r1', seat)).not.toThrow();
    expect(loadClaimedSeat('r1')).toBeNull();
    expect(loadSavedSeat('r1')).toBeNull();
  });
});
