import { tr } from '../../i18n';
/**
 * Who sits at a seat, as the pregame stages show it: the player's name and
 * their commander's illustration (`art_crop`), painted in the seat's hue by
 * the caller's `[data-hue]`. Shared by the versus intro, "quem começa?", the
 * opening-hand table strip, the card sheets and the end-of-game screen.
 */
import { createContext, useContext, useRef } from 'react';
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
    name: view.players[seat]?.name ?? tr("assento {0}", [seat]),
    commander: cmd?.name,
    art: cmd ? artCrop(artOf(cmd.oracleId, cmd.faceIndex, cmd.printId)) : undefined,
  };
}

/**
 * `seatPlate` with a memory: a commander on the battlefield (or a seat that
 * lost, whose every object left the game) has no command-zone card to read the
 * art from, so the last plate seen with art stands in. Mount it where it sees
 * the whole game, not just the end.
 */
export function useSeatPlates(view: PlayerView | null): (seat: Seat) => SeatPlate {
  const seen = useRef(new Map<Seat, SeatPlate>());
  if (view) {
    for (const p of view.players) {
      const plate = seatPlate(view, p.seat);
      if (plate.art) seen.current.set(p.seat, plate);
    }
  }
  return (seat) => {
    const live = view ? seatPlate(view, seat) : { seat, name: tr("assento {0}", [seat]) };
    if (live.art) return live;
    const old = seen.current.get(seat);
    return old ? { ...old, name: live.name } : live;
  };
}

/** the table's remembering `plateOf` (useSeatPlates), for whatever it renders deep down */
export const SeatPlates = createContext<((seat: Seat) => SeatPlate) | null>(null);

export function usePlateOf(view: PlayerView): (seat: Seat) => SeatPlate {
  return useContext(SeatPlates) ?? ((seat) => seatPlate(view, seat));
}
