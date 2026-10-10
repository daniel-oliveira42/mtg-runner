/**
 * The "versus" beat when a table first comes up: every player's commander
 * slides in from their side of the table, in their seat's hue, then the
 * whole thing fades away. The next pregame screen waits for onComplete after
 * the fade; the AnimationQueue keeps running. A click can skip the hold.
 * Skipped when effect intensity is off.
 */
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { clockwiseOpponents } from '../../game/seatOrder';
import { seatPlate, type SeatPlate as Plate } from './seatPlate';
import { useFx } from './useFx';

const HOLD_MS = 1500;

function plates(view: PlayerView, youSeat: Seat): Plate[] {
  const order = [...clockwiseOpponents(view.players.length, youSeat), youSeat];
  return order.map((seat) => seatPlate(view, seat));
}

export function MatchIntro({ view, youSeat, onComplete }: { view: PlayerView; youSeat: Seat; onComplete: () => void }) {
  const fx = useFx();
  const [open, setOpen] = useState(fx.level !== 'off');
  const [list] = useState(() => plates(view, youSeat));

  useEffect(() => {
    if (fx.level === 'off') {
      setOpen(false);
      onComplete();
      return;
    }
    if (!open) return;
    const t = setTimeout(() => setOpen(false), HOLD_MS);
    return () => clearTimeout(t);
  }, [open, fx.level, onComplete]);

  const d = fx.dur(0.5);
  const opponents = list.slice(0, -1);
  const you = list[list.length - 1]!;
  return (
    <AnimatePresence onExitComplete={onComplete}>
      {open && (
        <motion.div
          className="match-intro"
          onClick={() => setOpen(false)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: d } }}
          transition={{ duration: d * 0.6 }}
        >
          <div className="match-intro__row">
            {opponents.map((p, i) => (
              <IntroPlate key={p.seat} plate={p} from={{ y: -120 }} delay={i * 0.08} d={d} />
            ))}
          </div>
          {/* the goldfish has nobody to face: just your commander */}
          {opponents.length > 0 && (
          <motion.div
            className="match-intro__vs"
            initial={{ scale: 2.2, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: d, delay: d * 0.6, ease: [0.2, 0.9, 0.3, 1.3] }}
          >
            VS
          </motion.div>
          )}
          <div className="match-intro__row">
            <IntroPlate plate={you} from={{ y: 120 }} delay={0.15} d={d} you />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function IntroPlate({ plate, from, delay, d, you = false }: { plate: Plate; from: { y: number }; delay: number; d: number; you?: boolean }) {
  return (
    <motion.div
      className={`match-intro__plate${you ? ' is-you' : ''}`}
      data-hue={plate.seat}
      initial={{ opacity: 0, ...from }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: d, delay, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <span className="match-intro__art" style={plate.art ? { backgroundImage: `url("${plate.art}")` } : undefined} />
      <span className="match-intro__label">
        <b>{plate.name}</b>
        {plate.commander ? <span>{plate.commander}</span> : null}
      </span>
    </motion.div>
  );
}
