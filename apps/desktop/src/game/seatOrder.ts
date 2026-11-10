/**
 * Seats other than yours, in turn order starting right after you and
 * wrapping around — "clockwise from you" (ADR-051's "quem começa" reveal
 * names this order explicitly: "1º Fulano → 2º … → 4º"). `Table.tsx`'s
 * opponent strips and the vista picker (`Controls.tsx`, via `App.tsx`) both
 * use this so a seat 2 viewer (online/LAN) sees the same layout logic a seat 0
 * viewer (always true in solo) already had by coincidence of ascending seat
 * order.
 */
import type { Seat } from '@mtg-runner/engine';

const NONE: ReadonlySet<Seat> = new Set();

export function clockwiseOpponents(nSeats: number, youSeat: Seat): Seat[] {
  return Array.from({ length: nSeats - 1 }, (_, i) => ((youSeat + 1 + i) % nSeats) as Seat);
}

/**
 * The classic table: every seat, you included, is one equal-size quadrant of
 * the same grid (ADR-023) — 2 seats: two rows; 3 seats: one row; 4 seats: 2x2.
 * You sit at the start of the last row: the leftmost seat, and with 4 seats
 * the bottom one. `hidden` seats (an eliminated player the viewer put away)
 * leave the grid, and it is laid out for the seats that remain.
 */
export function classicSeatGrid(nSeats: number, youSeat: Seat, hidden: ReadonlySet<Seat> = NONE) {
  const opponents = clockwiseOpponents(nSeats, youSeat).filter((s) => !hidden.has(s));
  const shown = opponents.length + 1;
  const columns = shown === 4 ? 2 : shown === 2 ? 1 : shown;
  const rows = shown === 4 || shown === 2 ? 2 : 1;
  const youIndex = (rows - 1) * columns;
  const seats = [...opponents.slice(0, youIndex), youSeat, ...opponents.slice(youIndex)];
  return { columns, rows, seats };
}

/**
 * "Your field + strips" (polimento §4.1): every opponent is one strip across
 * the top, left to right in turn order after you, and your board takes the
 * rest of the body. With two players the one strip is the whole width.
 * `hidden` seats get no strip.
 */
export function tableSeatLayout(nSeats: number, youSeat: Seat, hidden: ReadonlySet<Seat> = NONE) {
  const opponents = clockwiseOpponents(nSeats, youSeat).filter((s) => !hidden.has(s));
  return { opponents, strips: opponents.length, you: youSeat };
}
