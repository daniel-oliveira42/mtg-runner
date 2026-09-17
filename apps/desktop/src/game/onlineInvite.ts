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

export type ClaimedSeat = { seat: Seat; token: string; url: string };

export function saveClaimedSeat(roomId: string, claimed: ClaimedSeat): void {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + roomId, JSON.stringify(claimed));
  } catch {
    /* private mode */
  }
}

export function loadClaimedSeat(roomId: string): ClaimedSeat | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + roomId);
    if (!raw) return null;
    const v = JSON.parse(raw) as ClaimedSeat;
    if (typeof v.seat !== 'number' || !v.token || !v.url) return null;
    return v;
  } catch {
    return null;
  }
}
