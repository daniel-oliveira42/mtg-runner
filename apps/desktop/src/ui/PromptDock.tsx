/**
 * The topbar's "it's your move" dock: priority (cast/activate/reserve mana)
 * and the attack/block confirmation step (pair chips + confirm button) hang
 * here instead of floating over the board, since both need the field visible
 * underneath — combat itself is dragged straight on the cards
 * (CombatArrows.tsx), this is only the final confirm.
 *
 * Opens by itself on every new decision id and can be dismissed; unlike
 * StackDock it never reopens on its own for the SAME decision — only the
 * next one pops it back open.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function PromptDock({ prompt, decisionId }: { prompt: ReactNode; decisionId: number | null }) {
  const [open, setOpen] = useState(true);
  const dismissedFor = useRef<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(dismissedFor.current !== decisionId);
  }, [decisionId]);

  if (!prompt) return null;

  const close = () => {
    dismissedFor.current = decisionId;
    setOpen(false);
  };

  return (
    <div className="prompt-dock" ref={ref}>
      <button
        type="button"
        className={['prompt-dock__cta', open ? 'btn--picked' : 'prompt-dock__cta--glow'].filter(Boolean).join(' ')}
        title={open ? 'ocultar' : 'sua vez — mostrar'}
        onClick={() => setOpen((o) => !o)}
      >
        Sua vez
      </button>
      {open && (
        <div className="prompt-dock__panel">
          <button type="button" className="btn--quiet prompt-dock__close" title="ocultar" aria-label="ocultar" onClick={close}>
            ✕
          </button>
          {prompt}
        </div>
      )}
    </div>
  );
}
