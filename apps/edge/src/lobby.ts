/**
 * Waiting-room occupancy (V1.2.1 I2). Pure so tests don't need a Durable Object:
 * a seat is occupied while a lobby WebSocket is live, or while lastSeen is still
 * inside the reconnect grace window; bots fill the rest only when the room
 * actually starts, never at create.
 */
import type { PlayMode, Seat, StartingPlayerRule } from '@mtg-runner/engine';

/** Freshness window for lastSeen (covers reconnect grace after lobby WS drop). */
export const OCCUPANCY_MS = 45_000;
/**
 * After lobby WS close, keep the seat reserved this long for F5 reconnect: a
 * phone on a slow line can take longer than half a minute to load the app
 * again. Longer than OCCUPANCY_MS, so the room counts a running grace as an
 * occupied seat by itself (Room.heldLobbySeats).
 */
export const LOBBY_GRACE_MS = 60_000;
export const ALL_SEATS: Seat[] = [0, 1, 2, 3];

export type RoomPhase = 'lobby' | 'playing';
export type ClaimFail = 'invalid-seat' | 'started' | 'taken' | 'full' | 'fixed-seat';

export function isFresh(lastSeen: number | undefined, now: number, windowMs = OCCUPANCY_MS): boolean {
  return lastSeen !== undefined && now - lastSeen < windowMs;
}

/**
 * Occupied = open lobby socket, or lastSeen still inside the window (grace after
 * disconnect). Live sockets win even if lastSeen would have expired.
 */
export function occupancyOf(
  lastSeen: Record<string, number>,
  now: number,
  liveSeats?: ReadonlySet<number>,
  windowMs = OCCUPANCY_MS,
): { seat: Seat; occupied: boolean }[] {
  return ALL_SEATS.map((seat) => ({
    seat,
    occupied: (liveSeats?.has(seat) ?? false) || isFresh(lastSeen[String(seat)], now, windowMs),
  }));
}

export function occupiedSeats(
  lastSeen: Record<string, number>,
  now: number,
  liveSeats?: ReadonlySet<number>,
  windowMs = OCCUPANCY_MS,
): Seat[] {
  return occupancyOf(lastSeen, now, liveSeats, windowMs)
    .filter((s) => s.occupied)
    .map((s) => s.seat);
}

export function firstFreeSeat(
  lastSeen: Record<string, number>,
  now: number,
  liveSeats?: ReadonlySet<number>,
  windowMs = OCCUPANCY_MS,
): Seat | null {
  for (const seat of ALL_SEATS) {
    const occupied =
      (liveSeats?.has(seat) ?? false) || isFresh(lastSeen[String(seat)], now, windowMs);
    if (!occupied) return seat;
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

/**
 * Next Durable Object alarm: the earliest of lobby reservations, `wakeAt` (a
 * game seat that never connected turning away) and the lifecycle deadline.
 */
export function nextAlarmAt(
  expiresAt: number,
  lobbyGrace: Record<string, number> | undefined,
  now = Date.now(),
  wakeAt: number | null = null,
): number {
  let next = expiresAt;
  if (wakeAt !== null && wakeAt < next) next = wakeAt;
  if (lobbyGrace) {
    for (const dropAt of Object.values(lobbyGrace)) {
      if (dropAt < next) next = dropAt;
    }
  }
  // Never schedule in the past — DO alarms need a future timestamp.
  return Math.max(next, now + 1);
}

/**
 * Seats whose grace deadline has elapsed and that have no live lobby socket —
 * callers drop occupancy + rotate tokens.
 */
export function seatsPastGrace(
  lobbyGrace: Record<string, number>,
  now: number,
  liveSeats: ReadonlySet<number>,
): Seat[] {
  const out: Seat[] = [];
  for (const [key, dropAt] of Object.entries(lobbyGrace)) {
    if (dropAt > now) continue;
    const seat = Number(key) as Seat;
    if (!liveSeats.has(seat)) out.push(seat);
  }
  return out;
}

/** Empty seats become LinearBots at start — never earlier. */
export function botsAtStart(occupied: readonly Seat[]): Seat[] {
  const taken = new Set(occupied);
  return ALL_SEATS.filter((s) => !taken.has(s));
}

/**
 * Every person in the waiting room said "Pronto". The room starts on the last
 * one; a seat that joins after that is not ready, so nobody is dragged in.
 */
export function everyoneReady(occupied: readonly Seat[], ready: Readonly<Record<string, true>> | undefined): boolean {
  return occupied.length > 0 && occupied.every((s) => ready?.[String(s)] === true);
}

/**
 * How many bots the room asks for: `undefined` leaves it as it is, `null` goes
 * back to filling every empty seat, 0..3 is a number. Anything else is refused.
 */
export function parseBotCount(raw: unknown): { ok: true; value: number | null | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 3) return { ok: true, value: raw };
  return { ok: false };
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
  liveSeats?: ReadonlySet<number>,
): { ok: true; lastSeen: Record<string, number> } | { ok: false; error: ClaimFail } {
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) return { ok: false, error: 'invalid-seat' };
  if (phase !== 'lobby') return { ok: false, error: 'started' };
  const key = String(seat);
  const occupied =
    (liveSeats?.has(seat as Seat) ?? false) || isFresh(lastSeen[key], now, windowMs);
  if (occupied && !refresh) return { ok: false, error: 'taken' };
  return { ok: true, lastSeen: { ...lastSeen, [key]: now } };
}

/**
 * Auto-assign: refresh an already-held seat, take `prefer` if free, else first free.
 * Omitting both `seat` and `prefer` just takes the first free seat.
 * Seat is fixed after claim — callers must not move to another seat with the same token.
 */
export function autoClaim(
  phase: RoomPhase,
  lastSeen: Record<string, number>,
  now: number,
  opts: { seat?: number; prefer?: number; refresh?: boolean } = {},
  windowMs = OCCUPANCY_MS,
  liveSeats?: ReadonlySet<number>,
): { ok: true; seat: Seat; lastSeen: Record<string, number> } | { ok: false; error: ClaimFail } {
  if (phase !== 'lobby') return { ok: false, error: 'started' };

  if (opts.refresh && opts.seat !== undefined) {
    const r = tryClaimOrRefresh(phase, lastSeen, opts.seat, now, true, windowMs, liveSeats);
    if (!r.ok) return r;
    return { ok: true, seat: opts.seat as Seat, lastSeen: r.lastSeen };
  }

  const candidates: number[] = [];
  if (opts.seat !== undefined) candidates.push(opts.seat);
  else {
    if (opts.prefer !== undefined) candidates.push(opts.prefer);
    const free = firstFreeSeat(lastSeen, now, liveSeats, windowMs);
    if (free !== null && !candidates.includes(free)) candidates.push(free);
  }

  for (const seat of candidates) {
    const r = tryClaimOrRefresh(phase, lastSeen, seat, now, false, windowMs, liveSeats);
    if (r.ok) return { ok: true, seat: seat as Seat, lastSeen: r.lastSeen };
    if (r.error === 'invalid-seat' || r.error === 'started') return r;
  }

  if (opts.seat !== undefined) return { ok: false, error: 'taken' };
  return {
    ok: false,
    error: firstFreeSeat(lastSeen, now, liveSeats, windowMs) === null ? 'full' : 'taken',
  };
}

export function seatJoinUrl(wsOrigin: string, roomId: string, seat: number, token: string): string {
  return `${wsOrigin}/rooms/${roomId}?seat=${seat}&token=${token}`;
}

export function wsOriginFromHttp(protocol: string, host: string): string {
  return `${protocol === 'http:' ? 'ws:' : 'wss:'}//${host}`;
}

/**
 * A room's game seed: 32 random bits, never a client's pick. It picks the
 * leftover decks and stays in the room; the game's RNG comes from roomEntropy.
 */
export function roomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]! >>> 0;
}

/**
 * The game's RNG state (`GameConfig.entropy`): 128 random bits, rolled for
 * every deal. 32 bits are few enough for a seat to search offline from its own
 * opening hand and then read every hidden card.
 */
export function roomEntropy(): [number, number, number, number] {
  const w = crypto.getRandomValues(new Uint32Array(4));
  return [w[0]!, w[1]!, w[2]!, w[3]!];
}

/** Longest nickname the room keeps; the bar still has to fit "Jean · Aragorn". */
export const NICKNAME_MAX = 24;

/**
 * A nickname as the room stores it: control characters out, whitespace
 * collapsed, cut at NICKNAME_MAX. `null` when nothing is left — the seat then
 * plays under its deck's name.
 */
export function sanitizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // control and format characters (zero-width, bidi overrides) out
  const clean = raw.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return [...clean].slice(0, NICKNAME_MAX).join('').trim();
}

/** How the table plays and who starts, as the waiting room shows it to everyone. */
export interface RoomRules {
  play?: PlayMode;
  firstPlayer?: StartingPlayerRule;
}

/**
 * The rules a request body asks for. A field left out stays as it is; a value
 * the room does not know is an error, so nothing half-applies.
 */
export function parseRoomRules(body: { play?: unknown; firstPlayer?: unknown }): { ok: true; rules: RoomRules } | { ok: false; error: 'invalid play' | 'invalid firstPlayer' } {
  const rules: RoomRules = {};
  if (body.play !== undefined) {
    if (body.play !== 'scripted' && body.play !== 'table') return { ok: false, error: 'invalid play' };
    rules.play = body.play;
  }
  if (body.firstPlayer !== undefined) {
    if (body.firstPlayer !== 'd20' && body.firstPlayer !== 'random') return { ok: false, error: 'invalid firstPlayer' };
    rules.firstPlayer = body.firstPlayer;
  }
  return { ok: true, rules };
}

/** What a room keeps per seat between the waiting room and the game. */
export interface SeatRecords<D> {
  tokens: Record<string, string>;
  deckPicks: Record<string, number>;
  customDecks: Record<string, D>;
  names: Record<string, string>;
}

/**
 * The room back at the waiting room after a game (polimento 1.10): every game
 * seat in `present` goes back to the lobby seat it started from, with its token,
 * deck and nickname, held for the reconnect grace like a lobby socket that just
 * closed. Everyone else — bots and people away — leaves a free seat, its token
 * rotated so an old link sits nowhere.
 */
export function backToLobby<D>(
  byGame: SeatRecords<D>,
  seatMap: Readonly<Record<string, number>>,
  present: ReadonlySet<number>,
  now: number,
  freshToken: () => string,
): SeatRecords<D> & { lastSeen: Record<string, number>; lobbyGrace: Record<string, number> } {
  const out = {
    tokens: {} as Record<string, string>,
    deckPicks: {} as Record<string, number>,
    customDecks: {} as Record<string, D>,
    names: {} as Record<string, string>,
    lastSeen: {} as Record<string, number>,
    lobbyGrace: {} as Record<string, number>,
  };
  const lobbyOf = new Map(Object.entries(seatMap).map(([lobby, game]) => [game, lobby]));
  for (const seat of ALL_SEATS) out.tokens[String(seat)] = freshToken();
  for (const game of present) {
    const lobby = lobbyOf.get(game);
    const g = String(game);
    const token = byGame.tokens[g];
    if (lobby === undefined || !token) continue;
    out.tokens[lobby] = token;
    if (byGame.deckPicks[g] !== undefined) out.deckPicks[lobby] = byGame.deckPicks[g]!;
    if (byGame.customDecks[g] !== undefined) out.customDecks[lobby] = byGame.customDecks[g]!;
    if (byGame.names[g] !== undefined) out.names[lobby] = byGame.names[g]!;
    out.lastSeen[lobby] = now;
    out.lobbyGrace[lobby] = now + LOBBY_GRACE_MS;
  }
  return out;
}

/** Lobby-seat keyed records (names, decks) re-keyed to the dense game seats; seats left out of the game drop. */
export function toGameSeats<T>(byLobby: Readonly<Record<string, T>>, seatMap: Readonly<Record<string, number>>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [lobby, value] of Object.entries(byLobby)) {
    const game = seatMap[lobby];
    if (game !== undefined) out[String(game)] = value;
  }
  return out;
}
