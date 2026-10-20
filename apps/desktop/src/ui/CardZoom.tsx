/**
 * Hold Alt over a card to see it big, with its rules text beside it; let go and
 * it is gone. Works with the sidebar closed, and never competes with the
 * gestures the table already uses: left click decides, right click opens the
 * card menu, Space passes priority.
 *
 * Purely visual and `pointer-events: none`, so the card under the mouse keeps
 * its hover. The card shown is the inspector's (`inspected` in Table.tsx), but
 * only while the pointer is actually over a card: `[data-object-id]` is what
 * `CardBox` renders and `HiddenBox` does not, so a hidden hand never zooms.
 * Cards drawn outside `CardBox` (the opening-hand fan) opt in with `[data-zoom]`
 * instead — `data-object-id` is also how prompts and arrows find a card on
 * the board, and a second element carrying it would confuse them.
 */
import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { artOf } from '../game/setup';
import { CardBox } from './CardBox';
import { CardDetails, faceShown } from './CardInspector';
import { otherFaceIndexes } from './cardFaces';
import type { InspectedCard } from './Board';

export type ZoomSide = 'left' | 'right';

const isAlt = (e: KeyboardEvent) => e.key === 'Alt' || e.key === 'AltGraph';

export function useAltZoom(): { open: boolean; side: ZoomSide } {
  const [alt, setAlt] = useState(false);
  const [overCard, setOverCard] = useState(false);
  const [side, setSide] = useState<ZoomSide>('right');

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (!isAlt(e)) return;
      // a lone Alt would otherwise move focus to the browser's menu
      e.preventDefault();
      setAlt(true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (!isAlt(e)) return;
      e.preventDefault();
      setAlt(false);
    };
    // Alt+Tab never delivers the keyup
    const reset = () => setAlt(false);
    const onVisibility = () => document.hidden && reset();
    const onOver = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      setOverCard(!!target?.closest('[data-object-id], [data-zoom]'));
      // opposite the pointer, so the zoom never sits on top of what you are pointing at
      setSide(e.clientX > window.innerWidth / 2 ? 'left' : 'right');
      if (!e.altKey) setAlt(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerover', onOver);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerover', onOver);
    };
  }, []);

  return { open: alt && overCard, side };
}

export function CardZoom({ inspected, side }: { inspected: InspectedCard; side: ZoomSide }) {
  const { card, def, art } = inspected;
  const others = otherFaceIndexes(card, def);
  if (others.length === 0) {
    return (
      <div className={`card-zoom card-zoom--${side}`} aria-hidden>
        <CardBox card={card} def={def} art={art} layoutId="zoom-card" reference />
        <div className="card-zoom__text inspector__text">
          <CardDetails card={card} def={def} />
        </div>
      </div>
    );
  }
  // a double-faced card: every face side by side, the one that is up first, so
  // nobody has to transform it (or ask its owner to) just to read the back
  return (
    <div className={`card-zoom card-zoom--faces card-zoom--${side}`} aria-hidden>
      <div className="card-zoom__face">
        <CardBox card={card} def={def} art={art} layoutId="zoom-card" reference />
        <div className="card-zoom__text inspector__text">
          <CardDetails card={card} def={def} />
        </div>
      </div>
      {others.map((i) => {
        const shown = faceShown(card, def, i);
        return (
          <div key={i} className="card-zoom__face card-zoom__face--other">
            <span className="card-zoom__label">{tr("outra face")}</span>
            <CardBox card={shown} def={def} art={artOf(card.oracleId, i, card.printId)} layoutId={`zoom-card-${i}`} reference ignorePtPreview />
            <div className="card-zoom__text inspector__text">
              <CardDetails card={shown} def={def} ignorePtPreview />
            </div>
          </div>
        );
      })}
    </div>
  );
}
