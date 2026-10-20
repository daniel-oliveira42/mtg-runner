/**
 * Online waiting-room invites (V1.2.1 I2): one lobby link for the table, optional
 * `seat` to sit immediately. Distinct from a post-start `wss://…?seat=&token=` join.
 */
import type { Seat } from '@mtg-runner/engine';

export type LobbyInvite = {
  kind: 'lobby';
  roomId: string;
  lobby: string;
  seat?: Seat;
};

export type SeatInvite = {
  kind: 'seat';
  url: string;
  seat: Seat;
};

export type ParsedInvite = LobbyInvite | SeatInvite;

function asHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (/^(https?|wss?):\/\//i.test(trimmed)) return new URL(trimmed.replace(/^ws/i, 'http'));
    if (trimmed.startsWith('?') || trimmed.startsWith('/')) return new URL(`http://local.invalid${trimmed.startsWith('?') ? '/' : ''}${trimmed}`);
    if (trimmed.includes('room=') || trimmed.includes('lobby=')) return new URL(`http://local.invalid/?${trimmed.replace(/^\?/, '')}`);
    return new URL(trimmed);
  } catch {
    return null;
  }
}

function optionalSeat(raw: string | null): Seat | undefined {
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 3) return undefined;
  return n as Seat;
}

export function parseOnlineInvite(raw: string): ParsedInvite | null {
  const url = asHttpUrl(raw);
  if (!url) return null;
  const lobby = url.searchParams.get('lobby');
  const roomParam = url.searchParams.get('room');
  const pathRoom = url.pathname.match(/\/rooms\/([^/]+)$/)?.[1];
  const roomId = roomParam || pathRoom;
  if (roomId && lobby) {
    return { kind: 'lobby', roomId, lobby, seat: optionalSeat(url.searchParams.get('seat')) };
  }
  const token = url.searchParams.get('token');
  const seat = optionalSeat(url.searchParams.get('seat'));
  if (token && seat !== undefined) {
    const wire = raw.trim().replace(/^http/i, 'ws');
    const urlOut = /^(ws|wss):\/\//i.test(wire) ? wire : `wss://${raw.trim()}`;
    return { kind: 'seat', url: urlOut, seat };
  }
  return null;
}

export function parseLocationInvite(href: string): LobbyInvite | null {
  const parsed = parseOnlineInvite(href);
  return parsed?.kind === 'lobby' ? parsed : null;
}

/** Drops `?room=&lobby=` from the address bar, so a reload or a copied link no longer points at that room. */
export function clearLocationInvite(): void {
  window.history.replaceState(null, '', window.location.pathname);
}

export function buildClientInvite(
  origin: string,
  pathname: string,
  roomId: string,
  lobby: string,
  seat?: Seat,
): string {
  const u = new URL(pathname || '/', origin);
  u.searchParams.set('room', roomId);
  u.searchParams.set('lobby', lobby);
  if (seat !== undefined) u.searchParams.set('seat', String(seat));
  return u.toString();
}

const STORAGE_PREFIX = 'mtg-runner.room.';
/** A room expires long before this (apps/edge/src/ttl.ts); older saved seats are swept on the next save. */
const SAVED_SEAT_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export type ClaimedSeat = { seat: Seat; token: string; url: string };

/**
 * The seat lives in two places. `sessionStorage` is this tab's own seat and
 * wins on F5, so several tabs of one browser can still hold several lobby
 * seats. `localStorage` is the browser's last seat in the room: a tab opened
 * on the invite after the game started (the old one was closed) goes back to
 * it without a click (loadSavedSeat).
 */
export function saveClaimedSeat(roomId: string, claimed: ClaimedSeat): void {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + roomId, JSON.stringify(claimed));
  } catch {
    /* private mode */
  }
  try {
    const now = Date.now();
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const savedAt = (JSON.parse(localStorage.getItem(key) ?? '{}') as { savedAt?: number }).savedAt ?? 0;
      if (now - savedAt > SAVED_SEAT_MAX_AGE_MS) localStorage.removeItem(key);
    }
    localStorage.setItem(STORAGE_PREFIX + roomId, JSON.stringify({ ...claimed, savedAt: now }));
  } catch {
    /* private mode, or a foreign value under the prefix */
  }
}

function parseClaimed(raw: string | null): ClaimedSeat | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as ClaimedSeat;
    if (typeof v.seat !== 'number' || !v.token || !v.url) return null;
    return { seat: v.seat, token: v.token, url: v.url };
  } catch {
    return null;
  }
}

/** This tab's seat in the room. */
export function loadClaimedSeat(roomId: string): ClaimedSeat | null {
  try {
    return parseClaimed(sessionStorage.getItem(STORAGE_PREFIX + roomId));
  } catch {
    return null;
  }
}

/** This browser's last seat in the room, from any tab — only worth using once the game is on. */
export function loadSavedSeat(roomId: string): ClaimedSeat | null {
  try {
    return parseClaimed(localStorage.getItem(STORAGE_PREFIX + roomId));
  } catch {
    return null;
  }
}

/** The room no longer takes this seat's token (someone took it over): drop it everywhere. */
export function forgetClaimedSeat(roomId: string): void {
  try {
    sessionStorage.removeItem(STORAGE_PREFIX + roomId);
  } catch {
    /* private mode */
  }
  try {
    localStorage.removeItem(STORAGE_PREFIX + roomId);
  } catch {
    /* private mode */
  }
}
