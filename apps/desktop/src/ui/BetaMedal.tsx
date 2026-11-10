import { useId, type CSSProperties } from 'react';
import { tr, type MessageKey } from '../i18n';

type Symbol = 'frog' | 'angel' | 'grave' | 'quill' | 'spark';

const EMBLEMS: Record<string, { symbol: Symbol; label: MessageKey; color: string }> = {
  'founder-leo': { symbol: 'frog', label: 'Emblema de Leo: sapo', color: '#9ed2aa' },
  'founder-di': { symbol: 'angel', label: 'Emblema de Di: asas e pedra', color: '#e6e0be' },
  'founder-edu': { symbol: 'grave', label: 'Emblema de Edu: cemitério', color: '#bca9db' },
  'honorable-jean': { symbol: 'quill', label: 'Emblema de Jean: pena', color: '#a8c9dc' },
};

export const BETA_FRAME_LABELS = [
  'Moldura de bronze', 'Moldura de prata', 'Moldura de ouro', 'Moldura de ametista', 'Moldura lendária',
] as const;

/** Personal geometry never depends on access days, frame tier, or display nickname. */
function PersonalSymbol({ symbol }: { symbol: Symbol }) {
  switch (symbol) {
    case 'frog': return <>
      <path d="M10 20V14a7 7 0 0 1 14 0a7 7 0 0 1 14 0v6c5 3 6 8 2 12l5 6q3 5-4 5H31l-3-6h-8l-3 6H7q-7 0-4-5l5-6c-4-4-3-9 2-12Z" fill="currentColor" fillOpacity=".09" />
      <circle cx="17" cy="14" r="2.5" fill="currentColor" stroke="none" /><circle cx="31" cy="14" r="2.5" fill="currentColor" stroke="none" />
      <path d="M13 25q11 9 22 0M14 33l-3 7M34 33l3 7M20 37l-2-7M28 37l2-7" />
    </>;
    case 'angel': return <>
      <ellipse cx="24" cy="6" rx="7" ry="2.5" />
      <path d="M19 25C14 16 9 15 3 11c0 13 5 24 16 25M29 25c5-9 10-10 16-14c0 13-5 24-16 25" fill="currentColor" fillOpacity=".09" />
      <path d="M5 20l11 9M8 29l9 5M43 20l-11 9M40 29l-9 5M24 18l7 10-4 12h-6l-4-12ZM24 18v22M17 28h14" />
    </>;
    case 'grave': return <>
      <path d="M12 37V17a12 12 0 0 1 24 0v20ZM8 37h32v5H8Z" fill="currentColor" fillOpacity=".09" />
      <path d="M24 13v15M19 18h10M15 42l-4 3M33 42l4 3M4 30l3 4M44 30l-3 4M12 30l4-3 3 4-3 6" />
    </>;
    case 'quill': return <>
      <path d="M10 36C5 22 21 4 42 5c0 17-13 33-27 31ZM7 43L34 14M18 32l-2-10M24 26l10-1M29 21l-1-10" fill="currentColor" fillOpacity=".09" />
    </>;
    default: return <path d="M24 7l15 17-15 17L9 24ZM24 7v34M9 24h30" fill="currentColor" fillOpacity=".09" />;
  }
}

/** Presence decorates only the frame: leaves, facets, rays and a crest around a fixed emblem. */
export function BetaMedal({ memberId, level, small = false }: { memberId: string; level: number; small?: boolean }) {
  const gradient = useId().replace(/:/g, '');
  const emblem = EMBLEMS[memberId] ?? { symbol: 'spark', label: 'Emblema do beta', color: '#d8cba9' };
  return (
    <span className={`beta-medal${small ? ' beta-medal--small' : ''}`} data-level={level} data-emblem={emblem.symbol}
      style={{ '--emblem-color': emblem.color } as CSSProperties} role="img" aria-label={tr(emblem.label)}>
      <svg viewBox="0 0 100 108" fill="none" aria-hidden="true">
        <defs><linearGradient id={gradient} x1="15" y1="5" x2="85" y2="100" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--medal-light)" /><stop offset="0.48" stopColor="var(--medal-color)" /><stop offset="1" stopColor="var(--medal-dark)" />
        </linearGradient></defs>
        <g data-beta-frame={level}>
          {level >= 3 && <path d="M5 53h10M85 53h10M18 21l7 7M75 78l7 7M18 85l7-7M75 28l7-7" stroke="currentColor" strokeWidth="2" />}
          {level >= 1 && <g stroke="currentColor" strokeWidth="1.6" fill="currentColor" fillOpacity=".15">
            <path d="M36 90C10 83 7 55 18 34M64 90c26-7 29-35 18-56" fill="none" />
            <path d="M23 77Q10 79 12 65q11-1 11 12ZM17 61Q5 57 13 46q9 3 4 15ZM20 45q-7-10 4-16q6 9-4 16ZM77 77q13 2 11-12q-11-1-11 12ZM83 61q12-4 4-15q-9 3-4 15ZM80 45q7-10-4-16q-6 9 4 16Z" />
          </g>}
          <path d="M50 17L76 31V66L50 88L24 66V31Z" fill="#151923" stroke={`url(#${gradient})`} strokeWidth={level >= 2 ? 3 : 2} />
          {level >= 2 && <path d="M50 23L70 35V63L50 80L30 63V35Z" stroke="currentColor" strokeOpacity=".5" />}
          {level >= 4 && <path d="M39 8l5 11h12L61 8l-7 4-4-9-4 9ZM46 91l4 5 4-5" stroke={`url(#${gradient})`} strokeWidth="1.8" strokeLinejoin="round" fill="#151923" />}
          {Array.from({ length: level + 1 }, (_, i) => <circle key={i} cx={50 + (i - level / 2) * 8} cy="101" r="2" fill="currentColor" />)}
        </g>
        <g data-beta-symbol={emblem.symbol} transform="translate(29 32) scale(.875)" color="var(--emblem-color)" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <PersonalSymbol symbol={emblem.symbol} />
        </g>
      </svg>
    </span>
  );
}
