/**
 * "Próxima partida" (polimento 1.10): a finished online game goes back to the
 * room's waiting room, decks and nicknames kept. The seat asks the room with
 * its own seat token (`POST /rooms/:id/next`); every game socket then hears
 * `nextGame` and the client opens that waiting room (App.tsx).
 */
import type { Seat } from '@mtg-runner/engine';
import { edgeHttpBase } from './edgeBase';
import { edgeHttpError } from './edgeHttp';
import { tr } from '../i18n';

/** Where the room went back to, from the room's `nextGame` message. */
export type NextGame = { by: Seat; roomId: string; lobbyToken: string };

/** The room and seat token a game socket URL (`wss://…/rooms/:id?seat=&token=`) names. */
export function seatOfGameUrl(url: string): { roomId: string; seat: Seat; token: string } | null {
  let u: URL;
  try {
    u = new URL(url.replace(/^ws/i, 'http'));
  } catch {
    return null;
  }
  const roomId = u.pathname.match(/^\/rooms\/([^/]+)$/)?.[1];
  const token = u.searchParams.get('token');
  const seat = Number(u.searchParams.get('seat'));
  if (!roomId || !token || !Number.isInteger(seat) || seat < 0) return null;
  return { roomId, seat: seat as Seat, token };
}

/** Ask the room for the next game. `null` when it went; otherwise what to tell the player. */
export async function requestNextGame(gameUrl: string): Promise<string | null> {
  const target = seatOfGameUrl(gameUrl);
  const base = edgeHttpBase();
  if (!target || !base) return tr("Não deu para voltar à sala de espera.");
  const res = await fetch(`${base}/rooms/${target.roomId}/next`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seat: target.seat, token: target.token }),
  }).catch(() => null);
  if (!res) return tr("Não deu para voltar à sala de espera.");
  const denied = edgeHttpError(res);
  if (denied) return denied;
  if (res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  // someone else got there first: the room is already back in the waiting room
  if (body.error === 'not-playing') return null;
  return tr("Não deu para voltar à sala de espera.");
}
