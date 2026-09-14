/**
 * A card. With art it is the real thing at the real aspect ratio (5:7); the
 * printed name is already in the scan, so the overlay name lives only in the
 * inspector. Without art it falls back to a text box, so fixtures and
 * unimported cards still render.
 *
 * `layoutId` is the CardId so Motion carries the same physical card between
 * zones (ADR-006).
 */
import { motion } from 'motion/react';
import type { MouseEvent, ReactNode } from 'react';
import type { CardDefinition, ObjectView } from '@mtg-runner/engine';
import { manaSymbols } from './format';

export interface CardBoxProps {
  card: ObjectView;
  def?: CardDefinition;
  layoutId: string;
  art?: string;
  onClick?: () => void;
  /** reports the card under the mouse to the sidebar inspector — purely visual */
  onHover?: () => void;
  selected?: boolean;
  /** outlined: this card is a legal choice right now */
  choosable?: boolean;
  /** faded: a decision is open and this is not one of the options */
  dimmed?: boolean;
  /** incoming attacker (or similar): combat ring even if not a legal choice */
  spotlight?: boolean;
  /** declare-blockers: this creature can be dragged onto an attacker */
  grabbable?: boolean;
  /** declare-blockers: legal drop target for the creature being dragged / armed */
  droppable?: boolean;
  dropHover?: boolean;
  dragging?: boolean;
  /** preview the blocking ring before the engine has the assignment */
  blockingPreview?: boolean;
  badge?: ReactNode;
  compact?: boolean;
  onContextMenu?: (e: MouseEvent) => void;
  /** ctrl/cmd-click toggles this card into the multi-select batch (BatchMenu.tsx) */
  onToggleBatch?: () => void;
  /** part of the current batch selection — its own ring, distinct from `selected` (a decision pick) */
  batchSelected?: boolean;
}

export function CardBox({
  card,
  def,
  layoutId,
  art,
  onClick,
  onHover,
  selected,
  choosable,
  dimmed,
  spotlight,
  grabbable,
  droppable,
  dropHover,
  dragging,
  blockingPreview,
  badge,
  compact,
  onContextMenu,
  onToggleBatch,
  batchSelected,
}: CardBoxProps) {
  const cost = manaSymbols((def?.faces[card.faceIndex] ?? def?.faces[0])?.manaCost);
  const creature = card.power !== null && card.toughness !== null;
  const walker = card.types.includes('Planeswalker') && !creature;
  const loyalty = card.counters.loyalty;
  const counters = Object.entries(card.counters).filter(([k, n]) => n !== 0 && !(walker && k === 'loyalty'));
  const doesntUntap = card.modifiers.some((m) => m.flags?.includes('doesntUntap'));

  const cls = [
    'card',
    art ? 'card--art' : 'card--text',
    compact ? 'card--compact' : '',
    card.tapped ? 'card--tapped' : '',
    card.attachedTo !== null ? 'card--attached' : '',
    doesntUntap ? 'card--stuck' : '',
    selected ? 'card--selected' : '',
    batchSelected ? 'card--batchpicked' : '',
    choosable ? 'card--choosable' : '',
    dimmed ? 'card--dimmed' : '',
    onClick || grabbable ? 'card--clickable' : '',
    onToggleBatch ? 'card--batchable' : '',
    grabbable ? 'card--grabbable' : '',
    droppable ? 'card--droppable' : '',
    dropHover ? 'card--drop-hover' : '',
    dragging ? 'card--dragging' : '',
    card.attacking !== null || spotlight ? 'card--attacking' : '',
    card.blocking.length || blockingPreview ? 'card--blocking' : '',
  ]
    .filter(Boolean)
    .join(' ');

  // ctrl/cmd-click always means "toggle the batch selection", ahead of whatever
  // the card's plain click would otherwise do (a decision pick, most often)
  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (onToggleBatch && (e.ctrlKey || e.metaKey)) {
      e.stopPropagation();
      onToggleBatch();
      return;
    }
    onClick?.();
  };

  return (
    <motion.div
      layout={!dragging}
      layoutId={layoutId}
      className={cls}
      data-object-id={card.objectId}
      onClick={onClick || onToggleBatch ? handleClick : undefined}
      onMouseEnter={onHover}
      onContextMenu={onContextMenu}
      transition={{ duration: 0.22 }}
      title={card.name}
    >
      {/* Tilt lives outside Motion: the face flip owns `transform` on card__inner
          (ADR-032), which would otherwise swallow the CSS tap rotate. */}
      <div className="card__tilt">
        {/* keyed by face: a transform remounts the face with a flip, MTGA-style (ADR-032) */}
        <motion.div
          key={`face-${card.faceIndex}`}
          className="card__inner"
          initial={card.faceIndex > 0 ? { rotateY: -180, opacity: 0.4 } : false}
          animate={{ rotateY: 0, opacity: 1 }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
        >
        {art ? (
          <img className="card__art" src={art} alt={card.name} draggable={false} loading="lazy" />
        ) : (
          <div className="card__text">
            <div className="card__head">
              <span className="card__name">{card.name}</span>
              <span className="card__cost">
                {cost.map((s, i) => (
                  <i key={i} className={`pip pip--${s}`}>
                    {s}
                  </i>
                ))}
              </span>
            </div>
            <div className="card__types">
              {card.types.join(' ')}
              {card.subtypes.length ? ` — ${card.subtypes.join(' ')}` : ''}
            </div>
            {card.keywords.length > 0 && <div className="card__keywords">{card.keywords.join(', ')}</div>}
          </div>
        )}

        {/* overlays: readable on art and on the text fallback alike */}
        {creature && (
          <span className="card__pt">
            {card.power}/{card.toughness}
            {card.damage > 0 && <em>−{card.damage}</em>}
          </span>
        )}
        {counters.length > 0 && (
          <span className="card__counters">
            {counters.map(([k, n]) => (
              <b key={k}>
                {k === '+1/+1' ? `+${n}` : `${k} ${n}`}
              </b>
            ))}
          </span>
        )}
        {walker && loyalty !== undefined && (
          <span className="card__loyalty" title="lealdade">
            {loyalty}
          </span>
        )}
        {card.isToken && <span className="card__tag">ficha</span>}
        {!card.scripted && <span className="card__tag card__tag--paper">papelão</span>}
        {card.summoningSick && creature && <span className="card__sick" title="enjoo de invocação" />}
        {doesntUntap && <span className="card__stuck" title="não desvira" />}
        {badge && <div className="card__badge">{badge}</div>}
        </motion.div>
      </div>
    </motion.div>
  );
}

/** Someone else's hand: one card back per card, identity withheld (ADR-007). */
export function HiddenBox({ layoutId }: { layoutId: string }) {
  return (
    <motion.div layout layoutId={layoutId} className="card card--hidden" transition={{ duration: 0.22 }}>
      <div className="card__inner" />
    </motion.div>
  );
}
