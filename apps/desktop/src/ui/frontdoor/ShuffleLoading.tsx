import { tr } from '../../i18n';
import { motion } from 'motion/react';
import cardBack from '../../../public/card-back.jpg?inline';
import { useFx } from './useFx';

const BACKS = 5;

/** The small card back travels with the bundle: loading never requests it separately. */
export function ShuffleLoading() {
  const fx = useFx();
  const still = fx.level !== 'full';
  return (
    <div className="loading__stack">
      <div className="riffle" aria-hidden="true">
        {Array.from({ length: BACKS }, (_, i) => {
          const side = i % 2 === 0 ? -1 : 1;
          const fan = (i - (BACKS - 1) / 2) * 7;
          return (
            <motion.img
              key={i}
              className="riffle__back"
              src={cardBack}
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
      <div className="loading__caption" role="status">{tr("Embaralhando…")}</div>
    </div>
  );
}
