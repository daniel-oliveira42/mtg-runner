/**
 * A panel that hangs off a button in the table's chrome — the topbar menus,
 * the "Sua vez" dock. One rule set for all of them: Escape closes the newest
 * one (useDismiss.ts), opening one closes whichever other was open
 * (`exclusive`), a click outside closes it unless the panel is something you
 * work next to (`keepOnOutside`: the dock, while you click cards on the board),
 * and it never runs off the bottom of the window — it scrolls instead.
 */
import { motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useDismiss } from './useDismiss';
import { useFx } from './frontdoor/useFx';

const MARGIN = 8;

let closeCurrent: (() => void) | null = null;

export interface PopoverState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  /** the wrapper holding the trigger and the panel — clicks inside it are not "outside" */
  ref: RefObject<HTMLDivElement | null>;
}

export function usePopover(initial = false, { exclusive = true }: { exclusive?: boolean } = {}): PopoverState {
  const [open, setRaw] = useState(initial);
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(() => setRaw(false));

  const setOpen = useCallback(
    (next: boolean) => {
      if (exclusive) {
        if (next && closeCurrent !== close.current) {
          closeCurrent?.();
          closeCurrent = close.current;
        } else if (!next && closeCurrent === close.current) {
          closeCurrent = null;
        }
      }
      setRaw(next);
    },
    [exclusive],
  );

  // an unmount while open must not leave a dangling "current"
  useEffect(
    () => () => {
      if (closeCurrent === close.current) closeCurrent = null;
    },
    [],
  );
  // `initial` open (the dock popping up by itself) claims exclusivity too
  useEffect(() => {
    if (initial && exclusive) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { open, setOpen, toggle: () => setOpen(!open), ref };
}

export function PopoverPanel({
  pop,
  keepOnOutside = false,
  onDismiss,
  className,
  label,
  children,
}: {
  pop: PopoverState;
  keepOnOutside?: boolean;
  /** what Escape/outside does — defaults to closing */
  onDismiss?: () => void;
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  const fx = useFx();
  const panelRef = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const dismiss = onDismiss ?? (() => pop.setOpen(false));

  useDismiss(pop.open ? dismiss : null);

  useEffect(() => {
    if (!pop.open || keepOnOutside) return;
    const onDown = (e: PointerEvent) => {
      if (pop.ref.current && !pop.ref.current.contains(e.target as Node)) dismiss();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  });

  useLayoutEffect(() => {
    if (!pop.open) return;
    const fit = () => {
      const top = panelRef.current?.getBoundingClientRect().top;
      if (top !== undefined) setMaxHeight(Math.max(120, window.innerHeight - top - MARGIN));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [pop.open]);

  if (!pop.open) return null;
  return (
    <motion.div
      ref={panelRef}
      className={`popover${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-label={label}
      style={{ maxHeight }}
      initial={fx.level === 'off' ? false : { opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: fx.dur(0.16), ease: [0.2, 0.8, 0.2, 1] }}
    >
      {children}
    </motion.div>
  );
}
