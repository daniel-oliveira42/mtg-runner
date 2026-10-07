import type { PlayerView, Seat } from '@mtg-runner/engine';
import { artOf } from './artRegistry';
import { preparedArt } from './preparedArt';

/** Warm only visible cards of this player's opening hand, without publishing a future view. */
export function preloadOpeningArt(view: PlayerView | null | undefined, seat: Seat): void {
  if (!view || view.turn.number !== 0) return;
  for (const card of view.zones[seat]?.hand ?? []) {
    if ('hidden' in card) continue;
    const art = artOf(card.oracleId, card.faceIndex, card.printId);
    if (art) void preparedArt.prepare(art);
  }
}
