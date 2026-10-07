/**
 * Escape cancels an active advance and closes the newest open layer (dismissStack.ts). A
 * layer is registered while `onDismiss` is non-null; the order is the order
 * layers opened in. One capture-phase listener for the whole app, so the
 * table's own Escape (clear the batch selection, useShortcuts.ts) only sees
 * the key when no layer took it.
 */
import { useEffect, useRef } from 'react';
import { createDismissStack, type Dismiss } from './dismissStack';

const stack = createDismissStack();
let listening = false;
let cancelAdvance: (() => void) | null = null;

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.repeat) return;
      const cancelled = cancelAdvance !== null;
      cancelAdvance?.();
      const dismissed = stack.dismissTop();
      if (cancelled || dismissed) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
}

/** Shares the capture listener with dismissals, so an open menu cannot swallow cancellation. */
export function useEscapeAdvance(onCancel: (() => void) | null): void {
  const fn = useRef(onCancel);
  fn.current = onCancel;
  const active = onCancel !== null;
  useEffect(() => {
    if (!active) return;
    listen();
    const handler = () => fn.current?.();
    cancelAdvance = handler;
    return () => { if (cancelAdvance === handler) cancelAdvance = null; };
  }, [active]);
}

/** true while any menu, popover, dialog or sheet is open */
export function hasDismissLayer(): boolean {
  return stack.size() > 0;
}

export function useDismiss(onDismiss: Dismiss | null): void {
  const fn = useRef(onDismiss);
  fn.current = onDismiss;
  const active = onDismiss !== null;
  useEffect(() => {
    if (!active) return;
    listen();
    const id = stack.push(() => fn.current?.());
    return () => stack.remove(id);
  }, [active]);
}
