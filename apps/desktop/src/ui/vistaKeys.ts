/**
 * 1–4 and 0 switch the focus (polimento §3.3, §4.1): 1 is your field alone,
 * 2–4 the opponents in the order they sit on screen (clockwise from you, the
 * strips left to right), 0 the whole table.
 */
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { clockwiseOpponents } from '../game/seatOrder';
import type { TableVista } from './Controls';

/** No automatic focus before the first turn or after the game ends. */
export function activePlayerVista(enabled: boolean, view: Pick<PlayerView, 'turn' | 'over'> | null, youSeat: Seat): TableVista | null {
  if (!enabled || !view || view.turn.number <= 0 || view.over) return null;
  return view.turn.active === youSeat ? { kind: 'you' } : { kind: 'focus', seat: view.turn.active };
}

export function vistaForKey(key: string, nSeats: number, youSeat: Seat): TableVista | null {
  if (key === '0') return { kind: 'mesa' };
  if (key === '1') return { kind: 'you' };
  const i = ['2', '3', '4'].indexOf(key);
  if (i < 0) return null;
  const seat = clockwiseOpponents(nSeats, youSeat)[i];
  return seat === undefined ? null : { kind: 'focus', seat };
}
