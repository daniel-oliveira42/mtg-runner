/**
 * Seats other than yours, in turn order starting right after you and
 * wrapping around — "clockwise from you" (ADR-051's "quem começa" reveal
 * names this order explicitly: "1º Fulano → 2º … → 4º"). `Table.tsx`'s seat
 * grid and the vista picker (`Controls.tsx`, via `App.tsx`) both use this so
 * a seat 2 viewer (online/LAN) sees the same layout logic a seat 0 viewer
 * (always true in solo) already had by coincidence of ascending seat order.
 */
import type { Seat } from '@mtg-runner/engine';

export function clockwiseOpponents(nSeats: number, youSeat: Seat): Seat[] {
  return Array.from({ length: nSeats - 1 }, (_, i) => ((youSeat + 1 + i) % nSeats) as Seat);
}
