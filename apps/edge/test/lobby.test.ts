import { describe, expect, it } from 'vitest';
import {
  autoClaim,
  backToLobby,
  botsAtStart,
  dropSeat,
  firstFreeSeat,
  isFresh,
  LOBBY_GRACE_MS,
  NICKNAME_MAX,
  nextAlarmAt,
  occupancyOf,
  occupiedSeats,
  OCCUPANCY_MS,
  parseRoomRules,
  planStart,
  sanitizeNickname,
  seatJoinUrl,
  seatsPastGrace,
  toGameSeats,
  tryClaimOrRefresh,
  wsOriginFromHttp,
} from '../src/lobby';

describe('waiting-room occupancy', () => {
  it('treats lastSeen inside the occupancy window as occupied', () => {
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

  it('keeps a live lobby socket occupied even when lastSeen is stale', () => {
    const now = 100_000;
    const lastSeen = { '1': 0 };
    const live = new Set<0 | 1 | 2 | 3>([1]);
    expect(isFresh(lastSeen['1'], now)).toBe(false);
    expect(occupancyOf(lastSeen, now, live).map((s) => s.occupied)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(firstFreeSeat(lastSeen, now, live)).toBe(0);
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

  it('can drop a seat from occupancy (lobby WS grace expiry)', () => {
    const now = 30_000;
    const held = autoClaim('lobby', {}, now, {});
    expect(held).toEqual({ ok: true, seat: 0, lastSeen: { '0': now } });
    if (!held.ok) return;
    const released = dropSeat(held.lastSeen, 0);
    expect(released).toEqual({});
    expect(occupancyOf(released, now).map((s) => s.occupied)).toEqual([false, false, false, false]);
  });

  it('schedules the earliest lobby grace before room TTL', () => {
    const lastActive = 1_000_000;
    const ttl = 6 * 60 * 60 * 1000;
    const graceAt = lastActive + LOBBY_GRACE_MS;
    expect(nextAlarmAt(lastActive + ttl, { '0': graceAt }, lastActive)).toBe(graceAt);
    expect(nextAlarmAt(lastActive + ttl, {}, lastActive)).toBe(lastActive + ttl);
  });

  it('wakes up for a game seat that never connected turning away', () => {
    const lastActive = 1_000_000;
    const ttl = 6 * 60 * 60 * 1000;
    expect(nextAlarmAt(lastActive + ttl, {}, lastActive, lastActive + 20_000)).toBe(lastActive + 20_000);
    expect(nextAlarmAt(lastActive + ttl, {}, lastActive, null)).toBe(lastActive + ttl);
  });

  it('lists seats whose reconnect grace has elapsed without a live socket', () => {
    const now = 50_000;
    const grace = { '0': now - 1, '2': now + LOBBY_GRACE_MS };
    expect(seatsPastGrace(grace, now, new Set())).toEqual([0]);
    expect(seatsPastGrace(grace, now, new Set([0]))).toEqual([]);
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

describe('nicknames and room rules', () => {
  it('keeps a nickname printable and short, and clears an empty one', () => {
    expect(sanitizeNickname('  Jean   Paul ')).toBe('Jean Paul');
    expect(sanitizeNickname('Ana\u0000\u200b\u202e')).toBe('Ana');
    expect(sanitizeNickname('x'.repeat(40))).toHaveLength(NICKNAME_MAX);
    expect(sanitizeNickname('   ')).toBeNull();
    expect(sanitizeNickname(42)).toBeNull();
  });

  it('takes the rules a body names and refuses one it does not know', () => {
    expect(parseRoomRules({})).toEqual({ ok: true, rules: {} });
    expect(parseRoomRules({ play: 'table', firstPlayer: 'd20' })).toEqual({ ok: true, rules: { play: 'table', firstPlayer: 'd20' } });
    expect(parseRoomRules({ play: 'chaos' })).toEqual({ ok: false, error: 'invalid play' });
    expect(parseRoomRules({ firstPlayer: 'oldest' })).toEqual({ ok: false, error: 'invalid firstPlayer' });
  });

  it('re-keys lobby seats to game seats, dropping seats out of the game', () => {
    expect(toGameSeats({ '1': 'Ana', '3': 'Beto', '2': 'Caio' }, { '1': 0, '3': 1 })).toEqual({ '0': 'Ana', '1': 'Beto' });
  });
});

describe('back to the waiting room after a game', () => {
  // lobby seats 1, 2, 3 played as game seats 0, 1, 2; game seat 1 is away
  const seatMap = { '1': 0, '2': 1, '3': 2 };
  const byGame = {
    tokens: { '0': 'jean', '1': 'beto', '2': 'ana' },
    deckPicks: { '0': 4, '1': 5 },
    customDecks: { '2': { name: 'Colado' } },
    names: { '0': 'Jean', '1': 'Beto', '2': 'Ana' },
  };

  it('the seats still at the table go back to their lobby seats with token, deck and nickname', () => {
    let n = 0;
    const back = backToLobby(byGame, seatMap, new Set([0, 2]), 1000, () => `fresh${n++}`);
    expect(back.tokens['1']).toBe('jean');
    expect(back.tokens['3']).toBe('ana');
    expect(back.deckPicks).toEqual({ '1': 4 });
    expect(back.customDecks).toEqual({ '3': { name: 'Colado' } });
    expect(back.names).toEqual({ '1': 'Jean', '3': 'Ana' });
    expect(back.lastSeen).toEqual({ '1': 1000, '3': 1000 });
    expect(back.lobbyGrace).toEqual({ '1': 1000 + LOBBY_GRACE_MS, '3': 1000 + LOBBY_GRACE_MS });
  });

  it('a seat away is left free: no deck, no nickname, and its old token sits nowhere', () => {
    let n = 0;
    const back = backToLobby(byGame, seatMap, new Set([0, 2]), 1000, () => `fresh${n++}`);
    expect(Object.values(back.tokens)).not.toContain('beto');
    expect(back.tokens['0']).toMatch(/^fresh/);
    expect(back.tokens['2']).toMatch(/^fresh/);
    expect(back.lastSeen['2']).toBeUndefined();
    expect(Object.keys(back.tokens).sort()).toEqual(['0', '1', '2', '3']);
  });
});
