import type { PlayerView, Seat } from '@mtg-runner/engine';

/** A library look is a private manual session, outside casting and other looks. */
export function canLookLibrary(view: PlayerView, seat: Seat, connected: boolean): boolean {
  const player = view.players[seat];
  return connected && !view.over && view.turn.number > 0 && !!player?.manualAllowed && !player.lost &&
    (!view.pending || !['targets', 'payment', 'chooseX', 'chooseModes', 'librarySearch', 'arrangeTop'].includes(view.pending.kind));
}

export function lookCount(value: number, size: number): number {
  return Math.min(size, Math.max(1, Math.floor(value) || 1));
}
