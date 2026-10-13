import { tr } from '../../i18n';
import { errorMessage } from '../../i18n/errors';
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
import { ShuffleLoading } from './ShuffleLoading';

const QUIP_MS = 3200;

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
        <Frame title={tr("A mesa não subiu")} width="narrow">
          <p className="banner banner--error">{errorMessage(error)}</p>
          {onLeave ? (
            <div className="frame__actions">
              <button type="button" className="btn-hero" onClick={onLeave}>{tr("Voltar ao lobby")}</button>
            </div>
          ) : null}
        </Frame>
      </Backdrop>
    );
  }

  return (
    <Backdrop art={art} className="loading">
      <div className="loading__stack">
        <ShuffleLoading />
        <motion.p key={tr(quip)} className="loading__quip" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          “{quip}”
        </motion.p>
        {onLeave ? (
          <button type="button" className="btn-ghost loading__leave" onClick={onLeave}>{tr("Voltar ao lobby")}</button>
        ) : null}
      </div>
    </Backdrop>
  );
}
