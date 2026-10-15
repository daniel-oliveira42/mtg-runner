/**
 * Rubber-band (marquee) multi-select on empty board chrome — Windows Explorer
 * style. Starts only on empty space inside `.table__body`; combat arrow modes
 * own the same surface, so the caller disables this hook while they are active.
 */
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { ObjectId } from '@mtg-runner/engine';
import { normalizeRect, objectIdsInRect, type ScreenRect } from './marqueeHit';

const DRAG_THRESHOLD = 8;

/**
 * Never on a card, in a hand, on a player's bar or on any control, docks and
 * menus included: a drag there means something else, and a click on a control
 * must not clear the selection it is about to act on.
 */
const NOT_EMPTY = [
  '[data-object-id]',
  '.zone--hand',
  '.playerbar',
  'button, input, textarea, select, a, [data-no-gesture]',
  '.batch-dock, .card-menu, .zone-overlay, .history-overlay, .prompt-modal, .prompt-pill, .prompt-dock, .stack-dock, .stack-panel',
].join(', ');

export function isEmptyBoardTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as Element;
  return !el.closest(NOT_EMPTY) && !!el.closest('.table__body');
}

export function useMarqueeSelect(
  containerRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  setBatchSelect: (next: Set<ObjectId> | ((prev: Set<ObjectId>) => Set<ObjectId>)) => void,
  clearBatchSelect: () => void,
): {
  onPointerDown?: (e: ReactPointerEvent) => void;
  marqueeRect: ScreenRect | null;
} {
  const [marqueeRect, setMarqueeRect] = useState<ScreenRect | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const setBatchRef = useRef(setBatchSelect);
  setBatchRef.current = setBatchSelect;
  const clearRef = useRef(clearBatchSelect);
  clearRef.current = clearBatchSelect;

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (!enabledRef.current || e.button !== 0) return;
      if (!isEmptyBoardTarget(e.target)) return;
      const container = containerRef.current;
      if (!container) return;

      const origin = { x: e.clientX, y: e.clientY };
      const additive = e.ctrlKey || e.metaKey;
      let moved = false;
      let lastRect: ScreenRect | null = null;

      e.preventDefault();

      const move = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < DRAG_THRESHOLD && !moved) return;
        moved = true;
        lastRect = normalizeRect(origin, { x: ev.clientX, y: ev.clientY });
        setMarqueeRect(lastRect);
      };

      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        setMarqueeRect(null);

        if (!moved) {
          if (!additive) clearRef.current();
          return;
        }

        const rect = lastRect ?? normalizeRect(origin, { x: ev.clientX, y: ev.clientY });
        const hit = objectIdsInRect(container, rect);
        if (additive) {
          setBatchRef.current((prev) => {
            const next = new Set(prev);
            for (const id of hit) next.add(id);
            return next;
          });
        } else {
          setBatchRef.current(new Set(hit));
        }
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    [containerRef],
  );

  return {
    onPointerDown: enabled ? onPointerDown : undefined,
    marqueeRect,
  };
}
