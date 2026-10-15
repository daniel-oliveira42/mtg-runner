import type { PlayerView, Seat } from '@mtg-runner/engine';

/**
 * A library look is a private manual session, outside casting and other looks.
 * At the table each seat has its own (R12): only a session of yours blocks it.
 */
export function canLookLibrary(view: PlayerView, seat: Seat, connected: boolean): boolean {
  const player = view.players[seat];
  const p = view.pending;
  const blocking = !!p && (view.play !== 'table' || p.seat === seat) &&
    ['targets', 'payment', 'chooseX', 'chooseModes', 'librarySearch', 'arrangeTop'].includes(p.kind);
  return connected && !view.over && view.turn.number > 0 && !!player?.manualAllowed && !player.lost && !blocking;
}

/** Seats other than `you` looking at their library right now, at the table (R12). */
export function lookingSeats(view: PlayerView, you: Seat): Seat[] {
  if (view.play !== 'table' || view.turn.number === 0 || view.over) return [];
  return view.waiting.filter((s) => s !== you);
}

export function lookCount(value: number, size: number): number {
  return Math.min(size, Math.max(1, Math.floor(value) || 1));
}
