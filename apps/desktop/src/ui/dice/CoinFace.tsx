import { useId } from 'react';
import { COIN_BEADS, COIN_DETAILS, COIN_SYMBOLS } from './coinSymbols';
import { dieLabel } from './dieLabels';

/** The loading and no-WebGL coin carries the same engraving as the metal model. */
export function CoinFace({ value }: { value: 1 | 2 }) {
  const id = useId();
  return (
    <svg className="coin-face" viewBox="0 0 100 100" role="img" aria-label={dieLabel(2, value)}>
      <defs>
        <linearGradient id={`${id}-metal`} x1="0" y1="0" x2="0.85" y2="1">
          <stop stopColor="#f2dfac" />
          <stop offset="0.27" stopColor="#b08a46" />
          <stop offset="0.48" stopColor="#dfc18a" />
          <stop offset="0.72" stopColor="#9c7338" />
          <stop offset="1" stopColor="#e5cd98" />
        </linearGradient>
        <radialGradient id={`${id}-field`} cx="35%" cy="28%" r="75%">
          <stop stopColor="#d1b77e" />
          <stop offset="0.6" stopColor="#b08d53" />
          <stop offset="1" stopColor="#7b592d" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="49" fill={`url(#${id}-metal)`} stroke="#77552e" strokeWidth="1" />
      <circle cx="50" cy="50" r="46.5" fill={`url(#${id}-field)`} stroke="#f2dba4" strokeWidth="0.7" />
      <g fill="#efd6a0" stroke="#79582d" strokeWidth="0.3">
        {COIN_BEADS.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="0.7" />)}
      </g>
      <circle cx="50" cy="50" r="41.5" fill="none" stroke="#70502c" strokeWidth="0.55" />
      <circle cx="50" cy="50.6" r="41" fill="none" stroke="#e5c88f" strokeWidth="0.45" />
      <path d={COIN_SYMBOLS[value]} transform="translate(0 0.8)" fill="#6c4d28" />
      <path d={COIN_SYMBOLS[value]} fill={`url(#${id}-metal)`} stroke="#eddaa9" strokeWidth="0.4" />
      <path d={COIN_DETAILS[value]} transform="translate(0.2 0.25)" fill="none" stroke="#e6ca92" strokeWidth="0.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d={COIN_DETAILS[value]} fill="none" stroke="#78562e" strokeWidth="0.45" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M35 88H65" stroke="#e5c88f" strokeWidth="0.55" />
    </svg>
  );
}
