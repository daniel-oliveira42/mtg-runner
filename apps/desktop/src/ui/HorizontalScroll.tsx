import { tr } from '../i18n';
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Icon } from './Icon';
import { layoutContentWidth, scrollDestination, scrollLimits } from './scrollMetrics';

/** The existing viewport stays intact, including refs, motion layout and pointer handlers. */
export function HorizontalScroll({ children, label, className = '' }: {
  children: ReactElement;
  label: string;
  className?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLElement | null>(null);
  const [limits, setLimits] = useState({ overflow: false, previous: false, next: false });
  const [focused, setFocused] = useState<-1 | 1 | null>(null);

  useLayoutEffect(() => {
    const host = frame.current!;
    const el = host.firstElementChild as HTMLElement;
    viewport.current = el;
    let raf = 0;
    // the children to watch changed: re-listed on the next frame, once, not per mutation
    let stale = false;
    const measure = () => {
      if (stale) {
        stale = false;
        observe();
      }
      // In the classic board the rows own scrolling; in focus view the band owns it.
      const style = getComputedStyle(host);
      const enabled = style.display !== 'contents';
      // Room taken only on overflow is room the content would have without arrows.
      const onDemand = style.getPropertyValue('--scroll-reserve').trim() !== 'always';
      const gutter = onDemand ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0;
      const next = enabled ? scrollLimits(el.clientWidth, layoutContentWidth(el), el.scrollLeft, el.clientWidth + gutter)
        : { overflow: false, previous: false, next: false };
      setLimits((old) => old.overflow === next.overflow && old.previous === next.previous && old.next === next.next ? old : next);
    };
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    const observe = () => {
      resize.disconnect();
      resize.observe(host);
      resize.observe(el);
      const observeContent = (parent: Element) => {
        for (const child of parent.children) {
          resize.observe(child);
          if (getComputedStyle(child).display === 'contents') observeContent(child);
        }
      };
      observeContent(el);
    };
    // Re-listing reads every child's computed style: done on each mutation, a crowded
    // board forced a style pass per card dealt or moved. Text changes only resize.
    const mutation = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList')) stale = true;
      schedule();
    });
    mutation.observe(el, { childList: true, subtree: true, characterData: true });
    observe();
    el.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      mutation.disconnect();
      el.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  const move = (direction: -1 | 1) => {
    const el = viewport.current;
    if (!el) return;
    el.scrollTo({ left: scrollDestination(el.clientWidth, layoutContentWidth(el), el.scrollLeft, direction),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };

  return <div ref={frame} className={`horizontal-scroll ${className}`} data-overflow={limits.overflow || focused !== null || undefined}>
    {children}
    {([-1, 1] as const).map((direction) => {
      const available = direction === -1 ? limits.previous : limits.next;
      if (!available && focused !== direction) return null;
      return <div key={direction}
        className={`horizontal-scroll__edge horizontal-scroll__edge--${direction === -1 ? 'start' : 'end'}`}>
        <button type="button" className="horizontal-scroll__arrow"
          aria-label={tr("{0}: rolar para a {1}", [label, direction === -1 ? tr('esquerda') : tr('direita')])}
          aria-disabled={!available} onFocus={() => setFocused(direction)} onBlur={() => setFocused(null)}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            // These keys activate buttons, but also confirm/pass in the game.
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
          }}
          onClick={(event) => { event.stopPropagation(); if (available) move(direction); }}>
          <Icon icon={direction === -1 ? ChevronLeft : ChevronRight} size={18} strokeWidth={1.8} />
        </button>
      </div>;
    })}
  </div>;
}
