/**
 * The topbar's "it's your move" dock: priority leftovers (multi-activate,
 * MDFC land face, reserved mana) and the attack/block confirmation step hang
 * here instead of floating over the board, since both need the field visible
 * underneath — combat itself is dragged straight on the cards
 * (CombatArrows.tsx), this is only the final confirm.
 *
 * Opens by itself only when the board click is not the whole answer
 * (`startsOpen` from usePrompt.tsx): a highlighted land in hand does not pop
 * this. Combat confirmation and "which ability?" still do. Dismissing it
 * never reopens on its own for the SAME decision — only the next one that
 * wants to start open pops it back.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Icon } from './Icon';

export function PromptDock({
  prompt,
  decisionId,
  startsOpen,
}: {
  prompt: ReactNode;
  decisionId: number | null;
  startsOpen: boolean;
}) {
  const [open, setOpen] = useState(startsOpen);
  const dismissedFor = useRef<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(dismissedFor.current !== decisionId && startsOpen);
  }, [decisionId, startsOpen]);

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
            <Icon icon={X} size={14} />
          </button>
          {prompt}
        </div>
      )}
    </div>
  );
}
