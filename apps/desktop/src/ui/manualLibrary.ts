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

/**
 * At the table, a look at another player's library ("search target opponent's
 * library"): the same gate as your own, and a player still in the game.
 */
export function canLookOtherLibrary(view: PlayerView, seat: Seat, player: Seat, connected: boolean): boolean {
  const owner = view.players[player];
  return view.play === 'table' && player !== seat && !!owner && !owner.lost && canLookLibrary(view, seat, connected);
}

export type LibraryLook = PlayerView['libraryLooks'][number];

/** Library sessions of seats other than `you` right now, at the table (R12): who looks at whose library. */
export function othersLooking(view: PlayerView, you: Seat): LibraryLook[] {
  if (view.play !== 'table' || view.turn.number === 0 || view.over) return [];
  return (view.libraryLooks ?? []).filter((l) => l.seat !== you);
}

export function lookCount(value: number, size: number): number {
  return Math.min(size, Math.max(1, Math.floor(value) || 1));
}
