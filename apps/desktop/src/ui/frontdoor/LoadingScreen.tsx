/**
 * Between "Jogar" and the first view: your commander behind a deck of card
 * backs riffling over and over, plus a table quip that changes every few
 * seconds. Intensity `off` leaves the backs as a still fan. A failed start
 * shows the error in a frame with the way back to the lobby, as before.
 */
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { pickQuip } from '../../game/quips';
import { Backdrop } from './Backdrop';
import { Frame } from './Frame';
import { useFx } from './useFx';

const BACKS = 5;
const QUIP_MS = 3200;

function Riffle() {
  const fx = useFx();
  const still = fx.level === 'off';
  return (
    <div className="riffle" aria-hidden>
      {Array.from({ length: BACKS }, (_, i) => {
        const side = i % 2 === 0 ? -1 : 1;
        const fan = (i - (BACKS - 1) / 2) * 7;
        return (
          <motion.img
            key={i}
            className="riffle__back"
            src="/card-back.jpg"
            alt=""
            draggable={false}
            initial={false}
            animate={
              still
                ? { rotate: fan, x: fan * 3, y: 0 }
                : {
                    rotate: [0, side * 14, side * 14, 0],
                    x: [0, side * 46, side * 46, 0],
                    y: [i * -1.5, -8, -8, i * -1.5],
                  }
            }
            transition={
              still
                ? { duration: 0 }
                : { duration: fx.dur(1.4), times: [0, 0.35, 0.6, 1], repeat: Infinity, repeatDelay: fx.dur(0.25), delay: fx.dur(i * 0.07), ease: 'easeInOut' }
            }
            style={{ zIndex: i }}
          />
        );
      })}
    </div>
  );
}

export function LoadingScreen({ art, error, onLeave }: { art?: string; error?: string | null; onLeave?: () => void }) {
  const [quip, setQuip] = useState(pickQuip);
  useEffect(() => {
    if (error) return;
    const t = setInterval(() => setQuip(pickQuip()), QUIP_MS);
    return () => clearInterval(t);
  }, [error]);

  if (error) {
    return (
      <Backdrop art={art} className="loading">
        <Frame title="A mesa não subiu" width="narrow">
          <p className="banner banner--error">{error}</p>
          {onLeave ? (
            <div className="frame__actions">
              <button type="button" className="btn-hero" onClick={onLeave}>
                Voltar ao lobby
              </button>
            </div>
          ) : null}
        </Frame>
      </Backdrop>
    );
  }

  return (
    <Backdrop art={art} className="loading">
      <div className="loading__stack">
        <Riffle />
        <div className="loading__caption">Embaralhando…</div>
        <motion.p key={quip} className="loading__quip" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          “{quip}”
        </motion.p>
        {onLeave ? (
          <button type="button" className="btn-ghost loading__leave" onClick={onLeave}>
            Voltar ao lobby
          </button>
        ) : null}
      </div>
    </Backdrop>
  );
}
