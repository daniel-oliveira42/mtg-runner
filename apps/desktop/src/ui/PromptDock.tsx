import { tr } from '../i18n';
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
 * (Escape, the button) never reopens on its own for the SAME decision — only
 * the next one that wants to start open pops it back. It is a popover like
 * the topbar menus (Popover.tsx), except a click on the board leaves it open:
 * that click is usually the answer you're building.
 *
 * The CTA stays mounted even with `prompt` null: Table.tsx holds the button
 * while the animation queue plays toward the next dock decision, so "Sua vez"
 * does not unmount and remount (and restart its glow) between actions.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { PopoverPanel, usePopover } from './Popover';

export function PromptDock({
  prompt,
  decisionId,
  startsOpen,
}: {
  prompt: ReactNode;
  decisionId: number | null;
  startsOpen: boolean;
}) {
  const pop = usePopover(startsOpen);
  const dismissedFor = useRef<number | null>(null);
  const { setOpen } = pop;

  useEffect(() => {
    setOpen(dismissedFor.current !== decisionId && startsOpen);
  }, [decisionId, startsOpen, setOpen]);

  const close = () => {
    dismissedFor.current = decisionId;
    setOpen(false);
  };

  return (
    <div className="prompt-dock popover-anchor" ref={pop.ref}>
      <button
        type="button"
        className={['prompt-dock__cta', pop.open ? 'is-open' : 'is-glowing'].join(' ')}
        title={pop.open ? tr("Ocultar") : tr("Sua vez — mostrar o que dá para fazer")}
        aria-expanded={pop.open}
        onClick={pop.open ? close : () => setOpen(true)}
      >{tr("Sua vez")}</button>
      {prompt && (
        <PopoverPanel pop={pop} keepOnOutside onDismiss={close} className="prompt-dock__panel" label={tr("Sua vez")}>
          {prompt}
        </PopoverPanel>
      )}
    </div>
  );
}
