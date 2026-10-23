import { describe, expect, it } from 'vitest';
import { nextAlarmAt } from '../src/lobby';
import { GAME_EMPTY_MS, GAME_OVER_MS, LOBBY_EMPTY_MS, LOBBY_IDLE_MS, ROOM_TTL_MS, lobbyEmptySince, roomDeadline, type RoomLifetime } from '../src/ttl';

const now = 1_000_000;
const base: RoomLifetime = { phase: 'playing', lastActiveAt: now, emptySince: null, endedAt: null };

describe('room lifecycle deadlines', () => {
  it.each([
    [{ ...base, phase: 'lobby', emptySince: now }, LOBBY_EMPTY_MS, 'lobby-empty'],
    [{ ...base, phase: 'lobby' }, LOBBY_IDLE_MS, 'lobby-idle'],
    [{ ...base, emptySince: now }, GAME_EMPTY_MS, 'game-empty'],
    [base, ROOM_TTL_MS, 'game-idle'],
    [{ ...base, endedAt: now }, GAME_OVER_MS, 'game-over'],
  ] as const)('expires at the boundary: %j', (meta, duration, reason) => {
    const deadline = roomDeadline(meta);
    expect(deadline).toEqual({ at: now + duration, reason });
    expect(now + duration - 1 >= deadline.at).toBe(false);
    expect(now + duration >= deadline.at).toBe(true);
  });

  it('uses the earliest applicable deadline and schedules presence/reservations before it', () => {
    // a finished game's half hour comes before the empty game's hour
    expect(roomDeadline({ ...base, emptySince: now, endedAt: now }).reason).toBe('game-over');
    const deadline = roomDeadline({ ...base, emptySince: now - GAME_EMPTY_MS + 1, endedAt: now });
    expect(deadline.reason).toBe('game-empty');
    expect(roomDeadline({ ...base, emptySince: now, endedAt: now - GAME_OVER_MS + 1 }).reason).toBe('game-over');
    expect(roomDeadline({ ...base, lastActiveAt: now - ROOM_TTL_MS, emptySince: now }).reason).toBe('game-idle');
    expect(nextAlarmAt(now + GAME_EMPTY_MS, { '0': now + 25_000 }, now, now + 20_000)).toBe(now + 20_000);
    expect(nextAlarmAt(now - 1, {}, now)).toBe(now + 1);
  });

  it('starts the empty lobby clock after the final reservation, not after delayed cleanup', () => {
    expect(lobbyEmptySince({}, {}, new Set(), now, now + 100)).toBe(now);
    expect(lobbyEmptySince({ '0': now }, {}, new Set(), null, now + 44_999)).toBeNull();
    expect(lobbyEmptySince({ '0': now }, {}, new Set(), null, now + 100_000)).toBe(now + 45_000);
    expect(lobbyEmptySince({ '0': now }, { '0': now + 25_000 }, new Set(), null, now + 25_000)).toBe(now + 25_000);
    expect(lobbyEmptySince({ '0': now, '1': now + 10_000 }, {}, new Set(), null, now + 60_000)).toBe(now + 55_000);
    expect(lobbyEmptySince({}, {}, new Set([0]), now, now + 100_000)).toBeNull();
  });
});
