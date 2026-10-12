/**
 * Table.tsx only mounts this for the "anchored" placement kinds
 * (promptPlacement.ts) — targets/chooseModes/chooseX/payment/enterUntapped/
 * resolveUnscripted/chooseObjects — floating this content next to the card
 * the decision is about (`promptAnchor.ts`). Content is untouched — this
 * file only decides placement, never what's rendered or what a button does.
 *
 * A cast's card lives on the stack, which only renders while `StackDock` is
 * open (or a `ZoneOverlay` happens to show it) — `document.querySelector`
 * looks everywhere, not just the board, but the card can still be genuinely
 * absent from the DOM. When that happens this falls back to a small fixed
 * panel in a top corner (never the bottom of the screen) instead of floating
 * invisibly forever, and keeps polling at a low rate so reopening the dock
 * mid-decision promotes it back to anchored.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { DecisionRequest, ObjectId, PendingSummary } from '@mtg-runner/engine';
import { pendingAnchor } from './promptAnchor';
import { MinimizeButton } from './PromptPill';

const MARGIN = 8; // same viewport margin CardMenu.tsx uses
const GAP = 10; // space between the card's bottom edge and the panel
const SETTLE_FRAMES = 24; // ~400ms of rAF polling while a layout animation settles
const RETRY_MS = 400; // slow poll while the anchor card isn't in the DOM yet

interface Pos {
  left: number;
  top: number;
  /** x of the notch inside the panel, or null when it does not sit below its card */
  notch: number | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

function useAnchoredPosition(
  panelRef: RefObject<HTMLDivElement | null>,
  anchorId: ObjectId | null,
  decisionId: number | null,
): { pos: Pos | null; settled: boolean } {
  const [pos, setPos] = useState<Pos | null>(null);
  const [settled, setSettled] = useState(false);

  useLayoutEffect(() => {
    setPos(null);
    setSettled(anchorId === null);
    if (anchorId === null) return;

    const measure = (): boolean => {
      const panel = panelRef.current;
      const el = document.querySelector(`[data-object-id="${anchorId}"]`);
      const card = el?.getBoundingClientRect();
      const found = !!panel && !!card && (card.width > 0 || card.height > 0);
      if (found && panel && card) {
        const panelRect = panel.getBoundingClientRect();
        const left = clamp(card.left + card.width / 2 - panelRect.width / 2, MARGIN, window.innerWidth - panelRect.width - MARGIN);
        const top = clamp(card.bottom + GAP, MARGIN, window.innerHeight - panelRect.height - MARGIN);
        setPos({
          left,
          top,
          // the notch points at the card only when the panel really hangs below it
          notch: top >= card.bottom ? clamp(card.left + card.width / 2 - left, 18, panelRect.width - 18) : null,
        });
        ro.observe(el as Element);
      } else {
        setPos(null);
      }
      setSettled(true);
      return found;
    };

    const ro = new ResizeObserver(measure);

    let raf = 0;
    let frames = 0;
    const settle = () => {
      measure();
      if (frames++ < SETTLE_FRAMES) raf = requestAnimationFrame(settle);
    };
    settle();

    const retry = window.setInterval(() => {
      if (measure()) window.clearInterval(retry);
    }, RETRY_MS);

    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(retry);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
    // anchorId/decisionId are the only signals that a fresh card needs finding
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorId, decisionId]);

  return { pos, settled };
}

export function PromptPanel({
  prompt,
  yourMove,
  pending,
  onMinimize,
}: {
  prompt: ReactNode;
  yourMove: boolean;
  pending: DecisionRequest | PendingSummary | null;
  onMinimize: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const anchorId = pendingAnchor(pending);
  const decisionId = pending?.id ?? null;
  const { pos, settled } = useAnchoredPosition(panelRef, anchorId, decisionId);
  const anchored = pos !== null;

  if (!prompt) return null;

  const style: CSSProperties = {};
  if (anchored) {
    style.left = pos.left;
    style.top = pos.top;
  }
  if (!settled) style.visibility = 'hidden';

  return (
    <div
      ref={panelRef}
      className={[
        'prompt-panel',
        anchored ? 'prompt-panel--anchored' : 'prompt-panel--fallback',
        yourMove ? 'prompt-panel--yours' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={Object.keys(style).length ? style : undefined}
    >
      {anchored && pos.notch !== null && <span className="prompt-panel__notch" style={{ left: pos.notch }} aria-hidden />}
      {prompt}
      <MinimizeButton onMinimize={onMinimize} />
    </div>
  );
}
