import { tr } from '../i18n';
/**
 * The shell every card sheet sits in — library search, arranging the top,
 * graveyard/exile and the history: a dimmed, blurred table behind a gold-framed
 * panel (the front door's `.frame` corners), with a hero strip carrying the
 * owner's commander art in their seat hue.
 *
 * Escape closes a sheet that only shows things (`onClose`) and minimizes one
 * that is a decision (`onMinimize`) — the engine is waiting on that choice,
 * there is no "never mind" to send. A card menu opened over the sheet gets the
 * Escape first.
 */
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { Minus, Search, X } from 'lucide-react';
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { artOf } from '../game/setup';
import { Icon } from './Icon';
import { CardDetail } from './frontdoor/CardDetail';
import { useFx } from './frontdoor/useFx';
import { useDismiss } from './useDismiss';
import type { TypeBucket, TypeKey } from './cardFilter';
import { useShowsScriptSplit } from './playMode';

export function CardSheet({
  eyebrow,
  title,
  count,
  hue,
  art,
  size = 'wide',
  hero = 'full',
  className,
  tools,
  footer,
  onClose,
  onMinimize,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  count?: ReactNode;
  hue?: Seat | null;
  /** the owner's commander illustration (`art_crop`) */
  art?: string;
  size?: 'wide' | 'narrow' | 'log';
  /** a decision keeps the strip short so the cards get the height */
  hero?: 'full' | 'compact';
  className?: string;
  /** controls in the hero strip, left of minimize/close */
  tools?: ReactNode;
  footer?: ReactNode;
  onClose?: () => void;
  onMinimize?: () => void;
  children: ReactNode;
}) {
  const fx = useFx();
  const still = fx.level === 'off';

  // a sheet that can be minimized never discards its picks on Escape or a stray click (polimento 2.2)
  const away = onMinimize ?? onClose;
  useDismiss(away ?? null);

  return (
    <div className={`sheet${className ? ` ${className}` : ''}`} data-fx={fx.level} onClick={away}>
      <motion.div
        className={`sheet__panel sheet__panel--${size}`}
        data-hue={hue ?? undefined}
        role="dialog"
        aria-label={typeof title === 'string' ? title : undefined}
        onClick={(e) => e.stopPropagation()}
        initial={still ? false : { opacity: 0, y: 18, scale: 0.975 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: fx.dur(0.32), ease: [0.2, 0.8, 0.2, 1] }}
      >
        <span className="frame__corner frame__corner--tl" aria-hidden />
        <span className="frame__corner frame__corner--tr" aria-hidden />
        <span className="frame__corner frame__corner--bl" aria-hidden />
        <span className="frame__corner frame__corner--br" aria-hidden />
        <header className={`sheet__hero${art ? ' has-art' : ''}${hero === 'compact' ? ' is-compact' : ''}`}>
          {art && <span className="sheet__hero-art" style={{ backgroundImage: `url("${art}")` }} aria-hidden />}
          <span className="sheet__hero-shade" aria-hidden />
          <div className="sheet__hero-body">
            {eyebrow && <span className="sheet__eyebrow">{eyebrow}</span>}
            <h2 className="sheet__title">
              {title}
              {count !== undefined && <span className="sheet__count">{count}</span>}
            </h2>
          </div>
          <div className="sheet__tools">
            {tools}
            {onMinimize && (
              <button type="button" className="btn-ghost sheet__icon" onClick={onMinimize} title={tr("Minimizar (Esc)")} aria-label={tr("Minimizar")}>
                <Icon icon={Minus} size={16} />
              </button>
            )}
            {onClose && (
              <button type="button" className="btn-ghost sheet__icon" data-tutorial="sheet-close" onClick={onClose} title={onMinimize ? tr("Fechar") : tr("Fechar (Esc)")} aria-label={tr("Fechar")}>
                <Icon icon={X} size={16} />
              </button>
            )}
          </div>
        </header>
        <div className="sheet__body">{children}</div>
        {footer && <footer className="sheet__foot">{footer}</footer>}
      </motion.div>
    </div>
  );
}

/** the text box and the type chips over a pile */
export function SheetFilter({
  query,
  onQuery,
  buckets,
  type,
  onType,
  autoFocus,
  onEnter,
  placeholder = tr("Filtrar por nome ou tipo…"),
}: {
  query: string;
  onQuery: (q: string) => void;
  buckets?: TypeBucket[];
  type?: TypeKey | null;
  onType?: (t: TypeKey | null) => void;
  autoFocus?: boolean;
  /** Enter in the text box — the table's Enter shortcut skips text fields */
  onEnter?: () => void;
  placeholder?: string;
}) {
  return (
    <div className="sheet__filter">
      <label className="sheet__search">
        <Icon icon={Search} size={14} />
        <input
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={
            onEnter
              ? (e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  onEnter();
                }
              : undefined
          }
        />
      </label>
      {buckets && onType && (buckets.length > 1 || type) && (
        <div className="sheet__chips" role="group" aria-label={tr("Filtrar por tipo")}>
          <button type="button" className={`sheet__chip${type === null ? ' is-on' : ''}`} onClick={() => onType(null)}>{tr("Todas")}</button>
          {buckets.map((b) => (
            <button
              key={b.key}
              type="button"
              className={`sheet__chip${type === b.key ? ' is-on' : ''}`}
              onClick={() => onType(type === b.key ? null : b.key)}
            >
              {b.label} <span>{b.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** the big card at the side of a sheet: whatever the pointer last rested on */
export function SheetDetail({ card, view }: { card: ObjectView | null; view: PlayerView }) {
  const scriptSplit = useShowsScriptSplit();
  if (!card) {
    return (
      <aside className="deckviewer__detail sheet__detail sheet__detail--empty">
        <span>{tr("passe o mouse numa carta para ler")}</span>
      </aside>
    );
  }
  const def = view.defs[card.oracleId];
  return (
    <CardDetail
      className="sheet__detail"
      def={def}
      name={card.name}
      art={artOf(card.oracleId, card.faceIndex, card.printId)}
      faceIndex={card.faceIndex}
      manual={scriptSplit && !card.scripted && !card.types.includes('Land')}
    />
  );
}
