import { tr } from '../i18n';
import { useEffect, useState } from 'react';
import { Clock3, Timer } from 'lucide-react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { formatElapsed, playerElapsed } from './elapsedTime';
import { Icon } from './Icon';

function useClock(timing: PlayerView['timing']) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!timing || timing.endedAt !== null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timing?.tableStartedAt, timing?.endedAt]);

  return now;
}

export function PlayerTimers({ timing, seat, name }: {
  timing: PlayerView['timing']; seat: Seat; name: string;
}) {
  const now = useClock(timing);
  if (!timing) return null;
  const { current, total } = playerElapsed(timing, seat, now);
  const active = timing.turnSeat === seat && timing.turnStartedAt !== null;
  return (
    <span className={`player-timers${active ? ' player-timers--active' : ''}`} role="group" aria-label={tr("Tempo de {0}", [name])}>
      {active && (
        <span className="player-timers__clock player-timers__clock--turn" title={tr("Tempo do turno atual de {0}", [name])}>
          <Icon icon={Timer} size={12} />
          <span className="player-timers__readout"><span className="player-timers__label">{tr("Turno")}</span><span>{formatElapsed(0, current)}</span></span>
        </span>
      )}
      <span className="player-timers__clock" title={tr("Tempo acumulado de todos os turnos de {0}", [name])}>
        <Icon icon={Clock3} size={12} />
        <span className="player-timers__readout"><span className="player-timers__label">Total</span><span>{formatElapsed(0, total)}</span></span>
      </span>
    </span>
  );
}

export function TableDuration({ timing }: { timing: PlayerView['timing'] }) {
  const now = useClock(timing);
  if (!timing) return null;
  return (
    <span className="turn-counter__duration">
      <Icon icon={Clock3} size={12} />
      <span>{tr("Mesa")}</span>
      <b>{formatElapsed(timing.tableStartedAt, timing.endedAt ?? now)}</b>
    </span>
  );
}
