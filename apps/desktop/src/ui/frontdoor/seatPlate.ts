/**
 * Who sits at a seat, as the pregame stages show it: the player's name and
 * their commander's illustration (`art_crop`), painted in the seat's hue by
 * the caller's `[data-hue]`. Shared by the versus intro, "quem começa?" and
 * the opening-hand table strip.
 */
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { artOf } from '../../game/artRegistry';
import { artCrop } from '../../game/deckGallery';

export interface SeatPlate {
  seat: Seat;
  name: string;
  commander?: string;
  art?: string;
}

export function seatPlate(view: PlayerView, seat: Seat): SeatPlate {
  const cmd = view.zones[seat]?.command[0];
  return {
    seat,
    name: view.players[seat]?.name ?? `assento ${seat}`,
    commander: cmd?.name,
    art: cmd ? artCrop(artOf(cmd.oracleId, cmd.faceIndex, cmd.printId)) : undefined,
  };
}
