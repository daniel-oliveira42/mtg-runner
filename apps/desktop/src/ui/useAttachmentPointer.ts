import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { ObjectView, PlayerView, ObjectId } from '@mtg-runner/engine';
import { attachmentDrop, canSnapAttachment, isDraggableAttachment, type AttachmentDrag } from './attachmentDrag';
import { handlesCard } from './ownSide';

export function useAttachmentPointer(
  containerRef: RefObject<HTMLElement | null>,
  view: PlayerView | null,
  enabled: boolean,
  onAttach: (from: ObjectId, to: ObjectId | null) => void,
) {
  const [drag, setDrag] = useState<AttachmentDrag | null>(null);
  const live = useRef({ view, enabled, onAttach });
  live.current = { view, enabled, onAttach };
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  useEffect(() => {
    if (!enabled || (drag && !view?.battlefield.some((o) => o.objectId === drag.from))) {
      cleanup.current?.();
      setDrag(null);
    }
  }, [enabled, view, drag]);

  const onPointerDown = useCallback((e: ReactPointerEvent) => {
    const container = containerRef.current;
    if (!live.current.enabled || !container || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const element = (e.target as Element).closest<HTMLElement>('.row--board [data-object-id]');
    const sourceId = Number(element?.dataset.objectId);
    const source = live.current.view?.battlefield.find((o) => o.objectId === sourceId);
    if (!element || !source || !isDraggableAttachment(source) || !handlesCard(live.current.view!, live.current.view!.viewer, source)) return;
    cleanup.current?.();
    const bounds = element.getBoundingClientRect();
    const startX = e.clientX, startY = e.clientY, pointerId = e.pointerId;
    let moved = false;
    let clickTimer: ReturnType<typeof setTimeout> | undefined;
    const suppressClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const sourceNow = () => live.current.enabled ? live.current.view?.battlefield.find((o) => o.objectId === sourceId) : undefined;
    const dropAt = (x: number, y: number, card: ObjectView) => {
      const battlefield = live.current.view!.battlefield;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !container.contains(hit)) return { host: undefined, empty: false };
      const cardEl = hit.closest<HTMLElement>('[data-object-id]');
      if (cardEl) return { host: battlefield.find((o) => o.objectId === Number(cardEl.dataset.objectId)), empty: false };
      // A small magnetic margin around creature cards makes the snap forgiving.
      if (!hit.closest('.seats') || hit.closest('.zone--hand, .playerbar, button, a')) return { host: undefined, empty: false };
      let host: ObjectView | undefined;
      let nearest = 18;
      for (const target of container.querySelectorAll<HTMLElement>('.row--board [data-object-id]')) {
        const candidate = battlefield.find((o) => o.objectId === Number(target.dataset.objectId));
        if (!candidate || !canSnapAttachment(card, candidate, battlefield)) continue;
        const r = target.getBoundingClientRect();
        const distance = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
        if (distance < nearest) { nearest = distance; host = candidate; }
      }
      return { host, empty: !host };
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const card = sourceNow();
      if (!card) { finish(); return; }
      if (!moved && Math.hypot(event.clientX - startX, event.clientY - startY) < 8) return;
      if (!moved) window.addEventListener('click', suppressClick, true);
      moved = true;
      event.preventDefault();
      const { host, empty } = dropAt(event.clientX, event.clientY, card);
      setDrag({ from: sourceId, hover: host && canSnapAttachment(card, host, live.current.view!.battlefield) ? host.objectId : null,
        x: bounds.left + event.clientX - startX, y: bounds.top + event.clientY - startY,
        width: bounds.width, height: bounds.height, detach: empty && card.attachedTo !== null });
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', cancel);
      setDrag(null);
      // Consume the synthetic click after pointerup, preserving simple card clicks.
      clickTimer = setTimeout(() => { window.removeEventListener('click', suppressClick, true); cleanup.current = null; }, 0);
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const card = sourceNow();
      if (moved && card) {
        const { host, empty } = dropAt(event.clientX, event.clientY, card);
        const to = attachmentDrop(card, host, empty, live.current.view!.battlefield);
        if (to !== undefined) live.current.onAttach(sourceId, to);
      }
      finish();
    };
    const cancel = () => finish();
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') finish(); };
    cleanup.current = () => { finish(); clearTimeout(clickTimer); window.removeEventListener('click', suppressClick, true); cleanup.current = null; };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', cancel);
  }, [containerRef]);
  return { attachmentDrag: drag, onAttachmentPointerDown: enabled ? onPointerDown : undefined };
}
