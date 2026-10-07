/**
 * Topbar turn tally: prominent turn number with round revealed on hover, then
 * whose turn it is in their seat hue, then the phase strip.
 */
import type { ReactNode } from 'react';
import type { Seat } from '@mtg-runner/engine';

export function TurnCounter({
  turn,
  round,
  activeName,
  activeSeat,
  phaseBar,
}: {
  turn: number;
  round: number;
  activeName: string;
  activeSeat: Seat;
  phaseBar: ReactNode;
}) {
  return (
    <span className="turn-counter">
      <span className="turn-counter__tally" tabIndex={0} title={`Rodada ${round}`}>
        <span className="turn-counter__num">{turn}</span>
        <span className="turn-counter__label">turno</span>
        <span className="turn-counter__round" role="tooltip">
          Rodada {round}
        </span>
      </span>
      <b className="turn-counter__active" data-hue={activeSeat} title={`Turno de ${activeName}`}>
        {activeName}
      </b>
      {phaseBar}
    </span>
  );
}
