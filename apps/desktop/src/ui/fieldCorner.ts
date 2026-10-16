/**
 * Where the docks and notices float (polimento §3.1, principle 5): the top
 * right corner of your field — under your seat bar, above your hand, never
 * over it. The corner is a fixed layer at the table's level (its z-index
 * has to beat the board's), so it is placed from the measured boxes of your
 * seat instead of living inside it. With your seat off screen (another seat
 * in focus) it sits under that seat's bar instead.
 */
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

export interface Box {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CornerBox {
  top: number;
  /** distance from the viewport's right edge */
  right: number;
  height: number;
  maxWidth: number;
}

/** room kept between the corner and the edges it sits against */
export const CORNER_INSET = 8;

/**
 * `field` is the band between the bottom of your seat bar and the top of your
 * hand, across your seat; without it, the board's own box.
 */
export function fieldCornerBox(field: Box | null, body: Box, viewportWidth: number): CornerBox {
  const area = field ?? body;
  const top = area.top + CORNER_INSET;
  const right = Math.max(0, viewportWidth - area.right) + CORNER_INSET;
  return {
    top,
    right,
    height: Math.max(0, area.bottom - CORNER_INSET - top),
    maxWidth: Math.max(0, area.right - area.left - 2 * CORNER_INSET),
  };
}

const shown = (el: HTMLElement | null) => (el && el.offsetParent !== null ? el : null);

/**
 * Your field's band; with another seat in focus, that seat's board under its
 * bar; null when neither is on screen.
 */
export function measureField(body: HTMLElement): Box | null {
  const you = shown(body.querySelector<HTMLElement>('.seat--you'));
  const seat = you ?? shown(body.querySelector<HTMLElement>('.seat.is-focused'));
  if (!seat) return null;
  const bar = seat.querySelector<HTMLElement>(':scope > .playerbar');
  const hand = you ? seat.querySelector<HTMLElement>(':scope > .zone--hand') : null;
  const s = seat.getBoundingClientRect();
  if (s.width === 0 || s.height === 0) return null;
  const top = bar ? bar.getBoundingClientRect().bottom : s.top;
  // the classic table's quadrant scrolls: the hand may be below what shows
  const bottom = Math.min(s.bottom, hand ? hand.getBoundingClientRect().top : s.bottom);
  return { top, right: s.right, bottom: Math.max(top, bottom), left: s.left };
}

const same = (a: CornerBox | null, b: CornerBox) =>
  !!a && a.top === b.top && a.right === b.right && a.height === b.height && a.maxWidth === b.maxWidth;

/**
 * The corner's style, measured after every render of the table (a vista
 * switch, the bar wrapping, a hand arriving), on every resize of the board and
 * on any scroll inside it.
 */
export function useFieldCorner(bodyRef: RefObject<HTMLElement | null>): CSSProperties {
  const [box, setBox] = useState<CornerBox | null>(null);
  // the board mounts after the loading screen: the listeners below wait for it
  const [body, setBody] = useState<HTMLElement | null>(null);
  const measure = () => {
    const body = bodyRef.current;
    if (!body) return;
    const next = fieldCornerBox(measureField(body), body.getBoundingClientRect(), window.innerWidth);
    const r = (n: number) => Math.round(n);
    const rounded = { top: r(next.top), right: r(next.right), height: r(next.height), maxWidth: r(next.maxWidth) };
    setBox((prev) => (same(prev, rounded) ? prev : rounded));
  };
  useLayoutEffect(() => {
    if (bodyRef.current !== body) setBody(bodyRef.current);
    measure();
  });
  useLayoutEffect(() => {
    if (!body || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(body);
    const seat = body.querySelector('.seat--you');
    if (seat) ro.observe(seat);
    window.addEventListener('resize', measure);
    body.addEventListener('scroll', measure, { capture: true, passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      body.removeEventListener('scroll', measure, { capture: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body]);
  if (!box) return { visibility: 'hidden' };
  return { top: box.top, right: box.right, height: box.height, maxWidth: box.maxWidth };
}
