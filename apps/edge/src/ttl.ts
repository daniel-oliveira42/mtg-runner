import { OCCUPANCY_MS, type RoomPhase } from './lobby';

/** Lifecycle deadlines are independent of storage writes and socket traffic. */
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
export const LOBBY_IDLE_MS = 30 * 60 * 1000;
export const LOBBY_EMPTY_MS = 5 * 60 * 1000;
export const GAME_EMPTY_MS = 60 * 60 * 1000;
export const GAME_OVER_MS = 30 * 60 * 1000;

export interface RoomLifetime {
  phase: RoomPhase;
  lastActiveAt: number;
  emptySince: number | null;
  endedAt: number | null;
}

export function roomDeadline(meta: RoomLifetime): { at: number; reason: string } {
  const lobby = meta.phase === 'lobby';
  let deadline = { at: meta.lastActiveAt + (lobby ? LOBBY_IDLE_MS : ROOM_TTL_MS), reason: lobby ? 'lobby-idle' : 'game-idle' };
  if (meta.emptySince !== null) {
    const at = meta.emptySince + (lobby ? LOBBY_EMPTY_MS : GAME_EMPTY_MS);
    if (at < deadline.at) deadline = { at, reason: lobby ? 'lobby-empty' : 'game-empty' };
  }
  if (!lobby && meta.endedAt !== null && meta.endedAt + GAME_OVER_MS < deadline.at) {
    deadline = { at: meta.endedAt + GAME_OVER_MS, reason: 'game-over' };
  }
  return deadline;
}

/** A disconnected socket's explicit grace replaces the initial claim reservation. */
export function lobbyReservations(lastSeen: Record<string, number>, grace: Record<string, number> = {}): Record<string, number> {
  return { ...Object.fromEntries(Object.entries(lastSeen).map(([seat, seen]) => [seat, seen + OCCUPANCY_MS])), ...grace };
}

/** Latest reservation defines when an unconnected lobby actually became empty. */
export function lobbyEmptySince(
  lastSeen: Record<string, number>,
  grace: Record<string, number> | undefined,
  live: ReadonlySet<number>,
  previous: number | null,
  now: number,
): number | null {
  if (live.size > 0) return null;
  const deadlines = Object.values(lobbyReservations(lastSeen, grace));
  const last = deadlines.length ? Math.max(...deadlines) : null;
  if (last !== null && last > now) return null;
  return previous ?? last ?? now;
}
