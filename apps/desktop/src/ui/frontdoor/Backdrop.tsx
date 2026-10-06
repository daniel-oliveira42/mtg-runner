/**
 * The stage behind every front-door screen: a commander's illustration,
 * blurred and darkened, drifting slowly; a vignette; embers rising in the
 * table's gold; and, when a seat is in play, a glow in that seat's hue.
 * A new `art` crossfades over the old one. Effect intensity `reduced` keeps
 * the art still, `off` drops it for the plain gradient the app always had.
 */
import { AnimatePresence, motion } from 'motion/react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { useFx } from './useFx';

const EMBERS = 14;

function BackdropArt({ src, drift, fade }: { src: string; drift: boolean; fade: number }) {
  const [state, setState] = useState<'loading' | 'ready' | 'broken'>('loading');
  if (state === 'broken') return null;
  return (
    <motion.div
      className="backdrop__art"
      initial={{ opacity: 0 }}
      animate={{ opacity: state === 'ready' ? 1 : 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: fade, ease: 'easeInOut' }}
    >
      <img
        className={`backdrop__img${drift ? ' is-drifting' : ''}`}
        src={src}
        alt=""
        decoding="async"
        draggable={false}
        onLoad={() => setState('ready')}
        onError={() => setState('broken')}
      />
    </motion.div>
  );
}

export function Backdrop({
  art,
  hue,
  className,
  children,
}: {
  /** an `art_crop` URL (deckGallery.ts's `artCrop`); none = gradient only */
  art?: string;
  hue?: Seat;
  className?: string;
  children?: ReactNode;
}) {
  const fx = useFx();
  return (
    <main className={`backdrop backdrop--${fx.level}${className ? ` ${className}` : ''}`} data-hue={hue}>
      <div className="backdrop__stage" aria-hidden>
        <AnimatePresence initial={false}>
          {art && fx.level !== 'off' && <BackdropArt key={art} src={art} drift={fx.level === 'full'} fade={fx.dur(1.2)} />}
        </AnimatePresence>
        {hue !== undefined && <div className="backdrop__hue" />}
        <div className="backdrop__vignette" />
        {fx.level === 'full' && (
          <div className="backdrop__embers">
            {Array.from({ length: EMBERS }, (_, i) => (
              <span key={i} style={{ '--i': i } as CSSProperties} />
            ))}
          </div>
        )}
      </div>
      <div className="backdrop__content">{children}</div>
    </main>
  );
}
