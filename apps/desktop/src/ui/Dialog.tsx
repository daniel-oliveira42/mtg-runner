/**
 * The table's modal shell — ajuda, configurações, kit manual: the front
 * door's gold frame over a dimmed table, a Fraunces title and the same X
 * (Esc) the card sheets use. Clicking the backdrop or Escape closes it
 * (useDismiss.ts — a card menu or popover opened over it closes first).
 */
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Icon } from './Icon';
import { useDismiss } from './useDismiss';
import { useFx } from './frontdoor/useFx';

export function Dialog({
  title,
  eyebrow,
  width = 'normal',
  className,
  onClose,
  children,
}: {
  title: string;
  eyebrow?: ReactNode;
  width?: 'narrow' | 'normal' | 'wide';
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const fx = useFx();
  useDismiss(onClose);
  return (
    <div className="dialog" data-fx={fx.level} onClick={onClose}>
      <motion.div
        className={`dialog__panel dialog__panel--${width}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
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
          <button type="button" className="btn-ghost dialog__close" onClick={onClose} title="Fechar (Esc)" aria-label="Fechar">
            <Icon icon={X} size={16} />
          </button>
        </header>
        <div className="dialog__body">{children}</div>
      </motion.div>
    </div>
  );
}
