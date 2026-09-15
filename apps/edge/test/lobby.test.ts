import { describe, expect, it } from 'vitest';
import {
  autoClaim,
  botsAtStart,
  dropSeat,
  firstFreeSeat,
  isFresh,
  occupancyOf,
  occupiedSeats,
  OCCUPANCY_MS,
  planStart,
  seatJoinUrl,
  tryClaimOrRefresh,
  wsOriginFromHttp,
} from '../src/lobby';

describe('waiting-room occupancy', () => {
  it('treats a heartbeat inside the window as occupied', () => {
    const now = 1_000_000;
    expect(isFresh(now - OCCUPANCY_MS + 1, now)).toBe(true);
    expect(isFresh(now - OCCUPANCY_MS, now)).toBe(false);
    expect(isFresh(undefined, now)).toBe(false);
  });

  it('lists occupied seats and leaves the rest free', () => {
    const now = 50_000;
    const lastSeen = { '0': now, '2': now - 1_000 };
    expect(occupiedSeats(lastSeen, now)).toEqual([0, 2]);
    expect(occupancyOf(lastSeen, now).map((s) => s.occupied)).toEqual([true, false, true, false]);
    expect(firstFreeSeat(lastSeen, now)).toBe(1);
  });

  it('fills bots only on the empty seats at start', () => {
    expect(botsAtStart([])).toEqual([0, 1, 2, 3]);
    expect(botsAtStart([0])).toEqual([1, 2, 3]);
    expect(botsAtStart([0, 1, 2, 3])).toEqual([]);
  });

  it('plans a start with a chosen bot count, including zero', () => {
    const twoHumans = planStart([0, 2], 0);
    expect(twoHumans.ok).toBe(true);
    if (!twoHumans.ok) return;
    expect(twoHumans.playerCount).toBe(2);
    expect(twoHumans.seatMap).toEqual({ '0': 0, '2': 1 });
    expect(twoHumans.botGameSeats).toEqual([]);

    const withBot = planStart([0], 1);
    expect(withBot.ok).toBe(true);
    if (!withBot.ok) return;
    expect(withBot.playerCount).toBe(2);
    expect(withBot.botLobbySeats).toEqual([1]);
    expect(withBot.botGameSeats).toEqual([1]);

    expect(planStart([0], 0)).toEqual({ ok: false, error: 'need-two' });
    expect(planStart([0], 4)).toEqual({ ok: false, error: 'bad-bot-count' });
  });

  it('refuses a second claim on a fresh seat unless refreshing', () => {
    const now = 10_000;
    const first = tryClaimOrRefresh('lobby', {}, 1, now, false);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const stolen = tryClaimOrRefresh('lobby', first.lastSeen, 1, now + 1, false);
    expect(stolen).toEqual({ ok: false, error: 'taken' });
    const mine = tryClaimOrRefresh('lobby', first.lastSeen, 1, now + 1, true);
    expect(mine.ok).toBe(true);
  });

  it('lets an expired seat be claimed again', () => {
    const now = OCCUPANCY_MS + 5;
    const again = tryClaimOrRefresh('lobby', { '2': 0 }, 2, now, false);
    expect(again.ok).toBe(true);
  });

  it('blocks claims after the game has started', () => {
    expect(tryClaimOrRefresh('playing', {}, 0, 1, false)).toEqual({ ok: false, error: 'started' });
  });

  it('auto-assigns the first free seat, preferring a hint when free', () => {
    const now = 20_000;
    const a = autoClaim('lobby', {}, now, {});
    expect(a).toEqual({ ok: true, seat: 0, lastSeen: { '0': now } });
    if (!a.ok) return;
    const b = autoClaim('lobby', a.lastSeen, now, { prefer: 0 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.seat).toBe(1);
    const c = autoClaim('lobby', b.lastSeen, now, { prefer: 3 });
    expect(c).toEqual({ ok: true, seat: 3, lastSeen: { ...b.lastSeen, '3': now } });
  });

  it('releases the old seat when moving after a claim', () => {
    const now = 30_000;
    const held = autoClaim('lobby', {}, now, {});
    expect(held).toEqual({ ok: true, seat: 0, lastSeen: { '0': now } });
    if (!held.ok) return;
    const moved = autoClaim('lobby', held.lastSeen, now + 1, { seat: 2 });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.seat).toBe(2);
    // autoClaim alone keeps the old seat — dropSeat is what the DO must apply.
    expect(moved.lastSeen).toEqual({ '0': now, '2': now + 1 });
    const released = dropSeat(moved.lastSeen, 0);
    expect(released).toEqual({ '2': now + 1 });
    expect(occupancyOf(released, now + 1).map((s) => s.occupied)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });

  it('reports full when every seat is occupied', () => {
    const now = 1;
    const full = { '0': now, '1': now, '2': now, '3': now };
    expect(autoClaim('lobby', full, now, {})).toEqual({ ok: false, error: 'full' });
  });

  it('builds the seat WebSocket URL from the HTTP origin', () => {
    expect(wsOriginFromHttp('https:', 'edge.example')).toBe('wss://edge.example');
    expect(seatJoinUrl('wss://edge.example', 'abc', 2, 'tok')).toBe(
      'wss://edge.example/rooms/abc?seat=2&token=tok',
    );
  });
});
