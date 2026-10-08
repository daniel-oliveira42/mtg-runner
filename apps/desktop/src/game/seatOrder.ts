/**
 * Seats other than yours, in turn order starting right after you and
 * wrapping around — "clockwise from you" (ADR-051's "quem começa" reveal
 * names this order explicitly: "1º Fulano → 2º … → 4º"). `Table.tsx`'s seat
 * grid and the vista picker (`Controls.tsx`, via `App.tsx`) both use this so
 * a seat 2 viewer (online/LAN) sees the same layout logic a seat 0 viewer
 * (always true in solo) already had by coincidence of ascending seat order.
 */
import type { Seat } from '@mtg-runner/engine';
import type { ThreeSeatLayout } from './settings';

export function clockwiseOpponents(nSeats: number, youSeat: Seat): Seat[] {
  return Array.from({ length: nSeats - 1 }, (_, i) => ((youSeat + 1 + i) % nSeats) as Seat);
}

export function canUseTriptych(nSeats: number): boolean {
  return nSeats >= 3;
}

/** Triptych puts every opponent above you; the regular grid keeps its seat order. */
export function tableSeatLayout(nSeats: number, youSeat: Seat, layout: ThreeSeatLayout) {
  const opponents = clockwiseOpponents(nSeats, youSeat);
  const triptych = canUseTriptych(nSeats) && layout === 'triptych';
  const columns = triptych ? nSeats - 1 : nSeats === 4 ? 2 : nSeats === 2 ? 1 : nSeats;
  const rows = triptych || nSeats === 4 || nSeats === 2 ? 2 : 1;
  const youIndex = (rows - 1) * columns;
  const seats = [...opponents.slice(0, youIndex), youSeat, ...opponents.slice(youIndex)];
  return { triptych, columns, rows, seats, opponents };
}
