/**
 * Topbar turn tally: prominent turn number with round revealed on hover.
 */
import type { ReactNode } from 'react';

export function TurnCounter({
  turn,
  round,
  activeName,
  phaseBar,
}: {
  turn: number;
  round: number;
  activeName: string;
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
      <b className="turn-counter__active">{activeName}</b>
      {phaseBar}
    </span>
  );
}
