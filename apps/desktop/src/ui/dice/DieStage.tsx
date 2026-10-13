import { tr } from '../../i18n';
/**
 * A roll worth watching. Your own roll takes the centre of the screen — the
 * room dims, the die tumbles big, the camera leans in as it slows, and the
 * result lands with a ring and a caption. Someone else's manual roll plays
 * `compact`: a smaller die near the top, no dimming, the table stays readable.
 *
 * Table.tsx mounts one per `dieRolled` (and your own `startingRollMade`) beat;
 * the animation queue holds the board long enough for it (animationQueue.ts).
 */
import { motion } from 'motion/react';
import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { useFx } from '../frontdoor/useFx';
import { accentOf, dieLabel, type DieSides } from './dieLabels';
import { Die3D } from './Die3D';

/** How long the die spins before landing, in seconds at speed 1. */
export const STAGE_TUMBLE_S = { own: 2.0, compact: 1.1 } as const;

export function DieStage({
  sides,
  value,
  seat,
  who,
  own,
}: {
  sides: DieSides;
  value: number;
  seat: Seat;
  /** the roller's name */
  who: string;
  /** your own roll: the full stage; anyone else's: compact */
  own: boolean;
}) {
  const fx = useFx();
  const [landed, setLanded] = useState(false);
  const accent = landed ? accentOf(sides, value) : null;
  const die = sides === 2 ? tr("moeda") : `d${sides}`;
  const result =
    accent === 'crit' ? tr("20 natural!") : accent === 'fumble' ? tr("1 natural") : sides === 2 ? capitalize(dieLabel(2, value)) : String(value);
  return (
    <motion.div
      className={['die-stage', own ? '' : 'die-stage--compact', accent ? `is-${accent}` : '', landed ? 'is-landed' : ''].filter(Boolean).join(' ')}
      data-hue={seat}
      role="status"
      aria-live="polite"
      initial={fx.level === 'off' ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: fx.dur(0.25) }}
    >
      <div className="die-stage__die">
        {landed && <span className="die-stage__ring" />}
        <Die3D
          sides={sides}
          value={value}
          tumble={{ durationMs: fx.dur(own ? STAGE_TUMBLE_S.own : STAGE_TUMBLE_S.compact) * 1000, settle: own ? 0.6 : 0.55, dolly: own }}
          onLanded={() => setLanded(true)}
        />
      </div>
      <div className="die-stage__caption">
        <span className="die-stage__who">
          {own ? tr("Você") : who} · {die}
        </span>
        <b className="die-stage__result">{landed ? result : tr("rolando…")}</b>
      </div>
    </motion.div>
  );
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
