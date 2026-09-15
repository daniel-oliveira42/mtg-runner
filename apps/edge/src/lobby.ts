/**
 * Waiting-room occupancy (V1.2.1 I2). Pure so tests don't need a Durable Object:
 * a seat is occupied while its last heartbeat is fresh; bots fill the rest only
 * when the room actually starts, never at create.
 */
import type { Seat } from '@mtg-runner/engine';

export const OCCUPANCY_MS = 45_000;
export const ALL_SEATS: Seat[] = [0, 1, 2, 3];

export type RoomPhase = 'lobby' | 'playing';
export type ClaimFail = 'invalid-seat' | 'started' | 'taken' | 'full';

export function isFresh(lastSeen: number | undefined, now: number, windowMs = OCCUPANCY_MS): boolean {
  return lastSeen !== undefined && now - lastSeen < windowMs;
}

export function occupancyOf(
  lastSeen: Record<string, number>,
  now: number,
  windowMs = OCCUPANCY_MS,
): { seat: Seat; occupied: boolean }[] {
  return ALL_SEATS.map((seat) => ({
    seat,
    occupied: isFresh(lastSeen[String(seat)], now, windowMs),
  }));
}

export function occupiedSeats(
  lastSeen: Record<string, number>,
  now: number,
  windowMs = OCCUPANCY_MS,
): Seat[] {
  return occupancyOf(lastSeen, now, windowMs)
    .filter((s) => s.occupied)
    .map((s) => s.seat);
}

export function firstFreeSeat(
  lastSeen: Record<string, number>,
  now: number,
  windowMs = OCCUPANCY_MS,
): Seat | null {
  for (const seat of ALL_SEATS) {
    if (!isFresh(lastSeen[String(seat)], now, windowMs)) return seat;
  }
  return null;
}

/** Drop a seat from occupancy without mutating the input map. */
export function dropSeat(
  lastSeen: Record<string, number>,
  seat: number,
): Record<string, number> {
  const next = { ...lastSeen };
  delete next[String(seat)];
  return next;
}

/** Empty seats become LinearBots at start — never earlier. */
export function botsAtStart(occupied: readonly Seat[]): Seat[] {
  const taken = new Set(occupied);
  return ALL_SEATS.filter((s) => !taken.has(s));
}

export type StartPlanFail = 'need-two' | 'bad-bot-count' | 'need-human';

/**
 * Humans keep their lobby seats until start; then we pack into dense game seats
 * 0..n-1. `botCount` of the empty lobby seats (lowest numbers first) become bots;
 * the rest are dropped from the table.
 */
export function planStart(
  occupied: readonly Seat[],
  botCount: number,
):
  | { ok: false; error: StartPlanFail }
  | {
      ok: true;
      /** lobby seats in the game, sorted — index in this list = game seat */
      lobbySeats: Seat[];
      botLobbySeats: Seat[];
      seatMap: Record<string, number>;
      botGameSeats: Seat[];
      playerCount: number;
    } {
  if (occupied.length < 1) return { ok: false, error: 'need-human' };
  const empty = ALL_SEATS.filter((s) => !occupied.includes(s));
  if (!Number.isInteger(botCount) || botCount < 0 || botCount > empty.length) {
    return { ok: false, error: 'bad-bot-count' };
  }
  const botLobbySeats = empty.slice(0, botCount);
  const lobbySeats = [...occupied, ...botLobbySeats].sort((a, b) => a - b);
  if (lobbySeats.length < 2) return { ok: false, error: 'need-two' };
  const seatMap: Record<string, number> = {};
  const botGameSeats: Seat[] = [];
  lobbySeats.forEach((lobby, game) => {
    seatMap[String(lobby)] = game;
    if (botLobbySeats.includes(lobby)) botGameSeats.push(game as Seat);
  });
  return {
    ok: true,
    lobbySeats,
    botLobbySeats,
    seatMap,
    botGameSeats,
    playerCount: lobbySeats.length,
  };
}

/**
 * Occupy a free (or expired) seat, or refresh one this client already holds.
 * A fresh seat you don't hold is `taken`.
 */
export function tryClaimOrRefresh(
  phase: RoomPhase,
  lastSeen: Record<string, number>,
  seat: number,
  now: number,
  refresh: boolean,
  windowMs = OCCUPANCY_MS,
): { ok: true; lastSeen: Record<string, number> } | { ok: false; error: ClaimFail } {
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) return { ok: false, error: 'invalid-seat' };
  if (phase !== 'lobby') return { ok: false, error: 'started' };
  const key = String(seat);
  if (isFresh(lastSeen[key], now, windowMs) && !refresh) return { ok: false, error: 'taken' };
  return { ok: true, lastSeen: { ...lastSeen, [key]: now } };
}

/**
 * Auto-assign: refresh an already-held seat, take `prefer` if free, else first free.
 * Omitting both `seat` and `prefer` just takes the first free seat.
 */
export function autoClaim(
  phase: RoomPhase,
  lastSeen: Record<string, number>,
  now: number,
  opts: { seat?: number; prefer?: number; refresh?: boolean } = {},
  windowMs = OCCUPANCY_MS,
): { ok: true; seat: Seat; lastSeen: Record<string, number> } | { ok: false; error: ClaimFail } {
  if (phase !== 'lobby') return { ok: false, error: 'started' };

  if (opts.refresh && opts.seat !== undefined) {
    const r = tryClaimOrRefresh(phase, lastSeen, opts.seat, now, true, windowMs);
    if (!r.ok) return r;
    return { ok: true, seat: opts.seat as Seat, lastSeen: r.lastSeen };
  }

  const candidates: number[] = [];
  if (opts.seat !== undefined) candidates.push(opts.seat);
  else {
    if (opts.prefer !== undefined) candidates.push(opts.prefer);
    const free = firstFreeSeat(lastSeen, now, windowMs);
    if (free !== null && !candidates.includes(free)) candidates.push(free);
  }

  for (const seat of candidates) {
    const r = tryClaimOrRefresh(phase, lastSeen, seat, now, false, windowMs);
    if (r.ok) return { ok: true, seat: seat as Seat, lastSeen: r.lastSeen };
    if (r.error === 'invalid-seat' || r.error === 'started') return r;
  }

  if (opts.seat !== undefined) return { ok: false, error: 'taken' };
  return { ok: false, error: firstFreeSeat(lastSeen, now, windowMs) === null ? 'full' : 'taken' };
}

export function seatJoinUrl(wsOrigin: string, roomId: string, seat: number, token: string): string {
  return `${wsOrigin}/rooms/${roomId}?seat=${seat}&token=${token}`;
}

export function wsOriginFromHttp(protocol: string, host: string): string {
  return `${protocol === 'http:' ? 'ws:' : 'wss:'}//${host}`;
}
