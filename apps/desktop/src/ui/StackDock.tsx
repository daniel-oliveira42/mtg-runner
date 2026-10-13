import { tr } from '../i18n';
/**
 * The stack as a floating call-to-action over the board instead of a sidebar
 * block: a "Stack" button in the corner of the field — naming what's on top,
 * in its controller's hue — and a non-modal panel above it, so the cards
 * underneath stay clickable while you respond.
 *
 * The panel opens by itself whenever the stack grows and closes when it
 * empties — until you close it yourself (the X, the button or Escape). From
 * then on it stays shut, through any number of spells, until you open it
 * again from the button, which turns the automatic behaviour back on.
 */
import { useEffect, useRef, useState } from 'react';
import { Layers, X } from 'lucide-react';
import { Stack, type ZoneProps } from './Board';
import { Icon } from './Icon';
import { useDismiss } from './useDismiss';

export function StackDock(zones: Omit<ZoneProps, 'seat' | 'hiddenLayoutId'>) {
  const n = zones.view.stack.length;
  const top = zones.view.stack.at(-1);
  const [open, setOpen] = useState(n > 0);
  // the player closed it: no more opening by itself
  const dismissed = useRef(false);
  const prev = useRef(n);

  useEffect(() => {
    if (n > prev.current && !dismissed.current) setOpen(true);
    else if (n === 0 && prev.current > 0) setOpen(false);
    prev.current = n;
  }, [n]);

  const close = () => {
    dismissed.current = true;
    setOpen(false);
  };
  const reopen = () => {
    dismissed.current = false;
    setOpen(true);
  };
  useDismiss(open && n > 0 ? close : null);

  return (
    <div className="stack-dock">
      {open && (
        <section className="stack-dock__panel" aria-label={tr("Stack")}>
          <header className="stack-dock__head">
            <span className="stack-dock__title">{tr("Stack")}<b>{n}</b>
            </span>
            {n > 1 && zones.view.play !== 'table' && <span className="stack-dock__hint">{tr("resolve de cima para baixo")}</span>}
            <button type="button" className="btn-icon stack-dock__close" title={tr("Fechar (Esc)")} aria-label={tr("fechar stack")} onClick={close}>
              <Icon icon={X} size={14} />
            </button>
          </header>
          <div className="stack-dock__list">
            <Stack {...zones} />
          </div>
        </section>
      )}
      <button
        type="button"
        className={['stack-dock__cta', n > 0 ? 'has-items' : '', open ? 'is-open' : ''].filter(Boolean).join(' ')}
        data-hue={top?.controller}
        title={open ? tr("Ocultar a stack") : tr("Mostrar a stack")}
        aria-expanded={open}
        onClick={open ? close : reopen}
      >
        <Icon icon={Layers} size={14} />
        <span className="stack-dock__label">{top ? top.name : tr("Stack")}</span>
        <b>{n}</b>
      </button>
    </div>
  );
}
