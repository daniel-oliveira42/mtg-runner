import { tr } from '../i18n';
/**
 * The table's modal shell — ajuda, configurações, kit manual: the front
 * door's gold frame over a dimmed table, a Fraunces title and the same X
 * (Esc) the card sheets use. Clicking the backdrop or Escape closes it
 * (useDismiss.ts — a card menu or popover opened over it closes first).
 */
import { motion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Icon } from './Icon';
import { useDismiss } from './useDismiss';
import { useFx } from './frontdoor/useFx';

export function Dialog({
  title,
  eyebrow,
  width = 'normal',
  className,
  blocking = false,
  descriptionId,
  onClose,
  children,
}: {
  title: string;
  eyebrow?: ReactNode;
  width?: 'narrow' | 'normal' | 'wide';
  className?: string;
  blocking?: boolean;
  descriptionId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const fx = useFx();
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(onClose);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return (
    <div className={`dialog${blocking ? ' dialog--confirmation' : ''}`} data-fx={fx.level} onClick={onClose}>
      <motion.div
        ref={panel}
        tabIndex={-1}
        onKeyDown={e => {
          // Tools keep table shortcuts available (Z and ? toggle them); confirmations
          // consume every key so the board cannot change while a decision is pending.
          if (blocking || e.key === 'Enter' || e.key === ' ') e.stopPropagation();
          if (e.key !== 'Tab') return;
          const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]')]
            .filter(element => element.getClientRects().length > 0);
          const first = controls[0]; const last = controls.at(-1);
          if (!first) { e.preventDefault(); return; }
          if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && (document.activeElement === last || document.activeElement === e.currentTarget)) { e.preventDefault(); first.focus(); }
        }}
        className={`dialog__panel dialog__panel--${width}${className ? ` ${className}` : ''}`}
        role={blocking ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={title}
        aria-describedby={descriptionId}
        onClick={(e) => e.stopPropagation()}
        initial={fx.level === 'off' ? false : { opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: fx.dur(0.28), ease: [0.2, 0.8, 0.2, 1] }}
      >
        <span className="frame__corner frame__corner--tl" aria-hidden />
        <span className="frame__corner frame__corner--tr" aria-hidden />
        <span className="frame__corner frame__corner--bl" aria-hidden />
        <span className="frame__corner frame__corner--br" aria-hidden />
        <header className="dialog__head">
          <div>
            {eyebrow && <span className="dialog__eyebrow">{eyebrow}</span>}
            <h2 className="dialog__title">{title}</h2>
          </div>
          <button type="button" className="btn-ghost dialog__close" onClick={onClose} title={tr("Fechar (Esc)")} aria-label={tr("Fechar")}>
            <Icon icon={X} size={16} />
          </button>
        </header>
        <div className="dialog__body">{children}</div>
      </motion.div>
    </div>
  );
}
