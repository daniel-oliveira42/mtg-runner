import { tr } from '../i18n';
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
  duration,
}: {
  turn: number;
  round: number;
  activeName: string;
  activeSeat: Seat;
  phaseBar: ReactNode;
  duration?: ReactNode;
}) {
  return (
    <span className="turn-counter">
      <span className="turn-counter__tally" tabIndex={0} aria-label={tr("Turno {0}, rodada {1}", [turn, round])}>
        <span className="turn-counter__num">{turn}</span>
        <span className="turn-counter__label">{tr("turno")}</span>
        <span className="turn-counter__round" role="tooltip">{tr("Rodada")}{' '}{round}
          {duration}
        </span>
      </span>
      <b className="turn-counter__active" data-hue={activeSeat} title={tr("Turno de {0}", [activeName])}>
        {activeName}
      </b>
      {phaseBar}
    </span>
  );
}
