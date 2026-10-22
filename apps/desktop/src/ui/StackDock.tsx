import { tr } from '../i18n';
/**
 * The stack as a call-to-action in the corner of your field (Table.tsx,
 * fieldCorner.ts) instead of a sidebar block: a "Stack" button naming what's
 * on top, in its controller's hue, and a non-modal panel under it, so the
 * cards underneath stay clickable while you respond. Button and panel are
 * separate pieces of the same corner, sharing `useStackDock`'s state.
 *
 * The panel opens by itself whenever the stack grows and closes when it
 * empties — until you close it yourself (the X, the button or Escape). From
 * then on it stays shut, through any number of spells, until you open it
 * again from the button, which turns the automatic behaviour back on.
 */
import { useEffect, useRef, useState } from 'react';
import { Layers, StickyNote, X } from 'lucide-react';
import type { PlayerView } from '@mtg-runner/engine';
import { Stack, type ZoneProps } from './Board';
import { StackNoteForm } from './StackNoteForm';
import { Icon } from './Icon';
import { useDismiss } from './useDismiss';

export interface StackDockState {
  open: boolean;
  close: () => void;
  reopen: () => void;
}

export function useStackDock(n: number): StackDockState {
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
  // an empty panel opened to put a note on the stack closes on Escape too
  useDismiss(open ? close : null);
  return { open, close, reopen };
}

export function StackDockButton({ view, dock }: { view: PlayerView; dock: StackDockState }) {
  const n = view.stack.length;
  const top = view.stack.at(-1);
  return (
    <button
      type="button"
      className={['stack-dock__cta', n > 0 ? 'has-items' : '', dock.open ? 'is-open' : ''].filter(Boolean).join(' ')}
      data-tutorial="stack"
      data-hue={top?.controller}
      title={dock.open ? tr("Ocultar a stack") : tr("Mostrar a stack")}
      aria-expanded={dock.open}
      onClick={dock.open ? dock.close : dock.reopen}
    >
      <Icon icon={Layers} size={14} />
      <span className="stack-dock__label">{top ? top.name : tr("Stack")}</span>
      <b>{n}</b>
    </button>
  );
}

export function StackDockPanel({ dock, ...zones }: Omit<ZoneProps, 'seat' | 'hiddenLayoutId'> & { dock: StackDockState }) {
  const n = zones.view.stack.length;
  // "Pôr na pilha…" without a card: the form sits between the header and the list
  const [noting, setNoting] = useState(false);
  const { onStackNote } = zones;
  if (!dock.open) return null;
  return (
    <section className="stack-dock stack-dock__panel" aria-label={tr("Stack")}>
      <header className="stack-dock__head">
        <span className="stack-dock__title">{tr("Stack")}<b>{n}</b>
        </span>
        {n > 1 && zones.view.play !== 'table' && <span className="stack-dock__hint">{tr("resolve de cima para baixo")}</span>}
        {onStackNote && (
          <button type="button" className={`btn-ghost stack-dock__note ${noting ? 'is-open' : ''}`} aria-expanded={noting}
            title={tr("Um item que não é carta: gatilho, habilidade, cópia de mágica")} onClick={() => setNoting(!noting)}>
            <Icon icon={StickyNote} size={13} />{tr("Pôr na pilha…")}
          </button>
        )}
        <button type="button" className="btn-icon stack-dock__close" title={tr("Fechar (Esc)")} aria-label={tr("fechar stack")} onClick={dock.close}>
          <Icon icon={X} size={14} />
        </button>
      </header>
      {onStackNote && noting && (
        <StackNoteForm autoFocus onSubmit={(text) => {
          onStackNote(text);
          setNoting(false);
        }} />
      )}
      <div className="stack-dock__list">
        <Stack {...zones} />
      </div>
    </section>
  );
}
