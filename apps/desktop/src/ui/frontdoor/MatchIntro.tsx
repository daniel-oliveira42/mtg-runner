/**
 * The "versus" beat when a table first comes up: every player's commander
 * slides in from their side of the table, in their seat's hue, then the
 * whole thing fades away. Overlay only — it never holds the AnimationQueue,
 * and a click (or the timer) dismisses it, so the d20 roll or the mulligan
 * underneath is never blocked for long. Skipped when effect intensity is off.
 */
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { artOf } from '../../game/artRegistry';
import { artCrop } from '../../game/deckGallery';
import { clockwiseOpponents } from '../../game/seatOrder';
import { useFx } from './useFx';

const HOLD_S = 1.7;

interface Plate {
  seat: Seat;
  name: string;
  commander?: string;
  art?: string;
}

function plates(view: PlayerView, youSeat: Seat): Plate[] {
  const order = [...clockwiseOpponents(view.players.length, youSeat), youSeat];
  return order.map((seat) => {
    const cmd = view.zones[seat]?.command[0];
    return {
      seat,
      name: view.players[seat]?.name ?? `assento ${seat}`,
      commander: cmd?.name,
      art: cmd ? artCrop(artOf(cmd.oracleId, cmd.faceIndex, cmd.printId)) : undefined,
    };
  });
}

export function MatchIntro({ view, youSeat }: { view: PlayerView; youSeat: Seat }) {
  const fx = useFx();
  const [open, setOpen] = useState(fx.level !== 'off');
  const [list] = useState(() => plates(view, youSeat));

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), fx.dur(HOLD_S) * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const d = fx.dur(0.5);
  const opponents = list.slice(0, -1);
  const you = list[list.length - 1]!;
  return (
    <AnimatePresence>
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
          <motion.div
            className="match-intro__vs"
            initial={{ scale: 2.2, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: d, delay: d * 0.6, ease: [0.2, 0.9, 0.3, 1.3] }}
          >
            VS
          </motion.div>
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
