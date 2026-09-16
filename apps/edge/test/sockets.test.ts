import { describe, expect, it } from 'vitest';
import { gameSocketsFor, lobbySocketsFor, otherHoldsSeat, readAttachment, type SeatAttachment } from '../src/sockets';

/** Stands in for a hibernatable WebSocket: only `deserializeAttachment` matters here. */
function fakeSocket(attachment: unknown): { deserializeAttachment(): unknown } {
  return { deserializeAttachment: () => attachment };
}

describe('readAttachment', () => {
  it('reads a game attachment', () => {
    expect(readAttachment(fakeSocket({ kind: 'game', seat: 2 }))).toEqual({ kind: 'game', seat: 2 });
  });

  it('reads a lobby attachment', () => {
    expect(readAttachment(fakeSocket({ kind: 'lobby', seat: 0 }))).toEqual({ kind: 'lobby', seat: 0 });
  });

  it('treats a legacy attachment without `kind` as a game socket', () => {
    expect(readAttachment(fakeSocket({ seat: 3 }))).toEqual({ kind: 'game', seat: 3 });
  });

  it('returns null for no attachment or a malformed one', () => {
    expect(readAttachment(fakeSocket(null))).toBeNull();
    expect(readAttachment(fakeSocket({ notASeat: true }))).toBeNull();
    expect(readAttachment(fakeSocket({ seat: 'zero' }))).toBeNull();
  });
});

describe('gameSocketsFor / lobbySocketsFor', () => {
  it('filters by seat and kind, ignoring the other kind and other seats', () => {
    const a = fakeSocket({ kind: 'game', seat: 1 });
    const b = fakeSocket({ kind: 'game', seat: 1 });
    const c = fakeSocket({ kind: 'game', seat: 2 });
    const d = fakeSocket({ kind: 'lobby', seat: 1 });

    expect(gameSocketsFor([a, b, c, d], 1)).toEqual([a, b]);
    expect(gameSocketsFor([a, b, c, d], 2)).toEqual([c]);
    expect(lobbySocketsFor([a, b, c, d], 1)).toEqual([d]);
  });

  it('returns an empty list when nothing matches', () => {
    expect(gameSocketsFor([fakeSocket({ kind: 'lobby', seat: 0 })], 0)).toEqual([]);
  });
});

describe('otherHoldsSeat', () => {
  it('excludes `self` by identity — a socket mid-close does not count as holding its own seat', () => {
    const self = fakeSocket({ kind: 'game', seat: 0 });
    // getWebSockets() still lists a socket that is in the middle of closing.
    const all = [self];
    expect(otherHoldsSeat(all, 0, self)).toBe(false);
  });

  it('is true when a DIFFERENT socket for the same seat exists (displacement)', () => {
    const oldSocket = fakeSocket({ kind: 'game', seat: 0 });
    const newSocket = fakeSocket({ kind: 'game', seat: 0 });
    expect(otherHoldsSeat([oldSocket, newSocket], 0, oldSocket)).toBe(true);
    expect(otherHoldsSeat([oldSocket, newSocket], 0, newSocket)).toBe(true);
  });

  it('ignores sockets for other seats or the other kind', () => {
    const self = fakeSocket({ kind: 'game', seat: 0 });
    const otherSeat = fakeSocket({ kind: 'game', seat: 1 });
    const lobbySameSeat = fakeSocket({ kind: 'lobby', seat: 0 });
    expect(otherHoldsSeat([self, otherSeat, lobbySameSeat], 0, self)).toBe(false);
  });

  it('checks the lobby kind when asked to', () => {
    const self = fakeSocket({ kind: 'lobby', seat: 0 });
    const other = fakeSocket({ kind: 'lobby', seat: 0 });
    expect(otherHoldsSeat([self, other], 0, self, 'lobby')).toBe(true);
    expect(otherHoldsSeat([self], 0, self, 'lobby')).toBe(false);
  });

  it('treats a legacy (kind-less) attachment as game for the identity check', () => {
    const self = fakeSocket({ seat: 0 });
    const legacyOther = fakeSocket({ seat: 0 });
    expect(otherHoldsSeat([self, legacyOther], 0, self)).toBe(true);
  });
});

// Type-only check that the exported type still matches the shape readAttachment returns.
const _t: SeatAttachment = { kind: 'game', seat: 0 };
void _t;
