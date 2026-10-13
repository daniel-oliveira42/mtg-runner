/**
 * The flat dice: what shows while the 3D scene loads, when WebGL is out, when
 * effects are off, and for the 'random' pick's "1º" badge. A d20 seen face-on —
 * the hexagonal silhouette with the front triangle and its facets — or a plain
 * tile for the d6 and the coin.
 */
import { motion } from 'motion/react';
import { COIN_SYMBOLS } from './coinSymbols';
import { dieLabel, type DieSides } from './dieLabels';

export function D20Svg({
  value,
  hot = false,
  rolling = false,
  still = false,
}: {
  value: number | string | null;
  hot?: boolean;
  rolling?: boolean;
  still?: boolean;
}) {
  return (
    <motion.span
      className={['d20', hot ? 'is-hot' : '', rolling ? 'is-rolling' : '', value === null ? 'is-blank' : ''].filter(Boolean).join(' ')}
      initial={still || value === null ? false : { scale: 0.4, rotate: -40, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={{ duration: 0.45, ease: [0.2, 0.9, 0.3, 1.3] }}
    >
      <svg viewBox="0 0 100 100" aria-hidden>
        <polygon className="d20__body" points="50,4 90,27 90,73 50,96 10,73 10,27" />
        <polygon className="d20__face" points="50,24 77,68 23,68" />
        <path
          className="d20__facet"
          d="M50,24 L50,4 M50,24 L10,27 M50,24 L90,27 M77,68 L90,27 M77,68 L90,73 M77,68 L50,96 M23,68 L10,27 M23,68 L10,73 M23,68 L50,96"
        />
      </svg>
      <span className="d20__value">{value ?? '?'}</span>
    </motion.span>
  );
}

export function FlatDie({ sides, value, hot }: { sides: DieSides; value: number | null; hot?: boolean }) {
  if (sides === 20) return <D20Svg value={value} hot={hot} still />;
  return (
    <span className={`flat-die flat-die--${sides === 2 ? 'coin' : 'd6'} ${hot ? 'is-hot' : ''}`}>
      {value === null ? (
        '?'
      ) : sides === 2 ? (
        <svg className="flat-die__symbol" viewBox="0 0 100 100" role="img" aria-label={dieLabel(2, value)}>
          <path d={COIN_SYMBOLS[value === 1 ? 1 : 2]} fillRule="evenodd" fill="currentColor" />
        </svg>
      ) : (
        dieLabel(sides, value)
      )}
    </span>
  );
}
