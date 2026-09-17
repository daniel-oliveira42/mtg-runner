/**
 * The stack as a floating call-to-action over the board instead of a sidebar
 * block: a "Stack · N" button in the corner of the field and a non-modal panel
 * above it, so the cards underneath stay clickable while you respond.
 *
 * The panel opens by itself whenever the stack grows and closes when it
 * empties — until you close it yourself. From then on it stays shut, through
 * any number of spells, until you open it again from the button, which turns
 * the automatic behaviour back on.
 */
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Stack, type ZoneProps } from './Board';
import { Icon } from './Icon';

export function StackDock(zones: Omit<ZoneProps, 'seat' | 'hiddenLayoutId'>) {
  const n = zones.view.stack.length;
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

  return (
    <div className="stack-dock">
      {open && (
        <div className="stack-dock__panel">
          <div className="stack-dock__head">
            <span>
              Stack <em>({n}){n > 1 ? ' — topo primeiro' : ''}</em>
            </span>
            <button type="button" className="btn--quiet" title="fechar" aria-label="fechar stack" onClick={close}>
              <Icon icon={X} size={14} />
            </button>
          </div>
          <div className="stack-dock__list">
            <Stack {...zones} />
          </div>
        </div>
      )}
      <button
        type="button"
        className={['stack-dock__cta', n > 0 ? 'has-items' : '', open ? 'btn--picked' : ''].filter(Boolean).join(' ')}
        title={open ? 'ocultar a stack' : 'mostrar a stack'}
        onClick={open ? close : reopen}
      >
        Stack <b>{n}</b>
      </button>
    </div>
  );
}
