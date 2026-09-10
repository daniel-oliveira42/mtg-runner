/**
 * A card is a box: name, cost, P/T, keywords. No art yet — the point of M3 step
 * one is the flow, not the looks. `layoutId` is the CardId so Motion carries the
 * same physical card between zones (ADR-006).
 */
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import type { CardDefinition, ObjectView } from '@mtg-runner/engine';
import { manaSymbols } from './format';

export interface CardBoxProps {
  card: ObjectView;
  def?: CardDefinition;
  layoutId: string;
  onClick?: () => void;
  selected?: boolean;
  /** dashed outline: this card is a legal choice right now */
  choosable?: boolean;
  badge?: ReactNode;
  compact?: boolean;
}

export function CardBox({ card, def, layoutId, onClick, selected, choosable, badge, compact }: CardBoxProps) {
  const cost = manaSymbols(def?.faces[0]?.manaCost);
  const creature = card.power !== null && card.toughness !== null;
  const cls = [
    'card',
    compact ? 'card--compact' : '',
    card.tapped ? 'card--tapped' : '',
    selected ? 'card--selected' : '',
    choosable ? 'card--choosable' : '',
    onClick ? 'card--clickable' : '',
    card.attacking !== null ? 'card--attacking' : '',
    card.blocking.length ? 'card--blocking' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <motion.div layout layoutId={layoutId} className={cls} onClick={onClick} transition={{ duration: 0.22 }}>
      <div className="card__inner">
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
          {card.isToken ? ' (ficha)' : ''}
          {!card.scripted ? ' · papelão' : ''}
        </div>
        {card.keywords.length > 0 && <div className="card__keywords">{card.keywords.join(', ')}</div>}
        <div className="card__foot">
          {creature && (
            <span className="card__pt">
              {card.power}/{card.toughness}
              {card.damage > 0 && <em className="card__dmg"> −{card.damage}</em>}
            </span>
          )}
          {Object.entries(card.counters)
            .filter(([, n]) => n !== 0)
            .map(([k, n]) => (
              <span key={k} className="card__counter">
                {k} {n}
              </span>
            ))}
          {card.summoningSick && creature && <span className="card__sick" title="enjoo de invocação">zzz</span>}
        </div>
        {badge && <div className="card__badge">{badge}</div>}
      </div>
    </motion.div>
  );
}

/** Someone else's hand: one box per card, identity withheld (ADR-007). */
export function HiddenBox({ layoutId }: { layoutId: string }) {
  return (
    <motion.div layout layoutId={layoutId} className="card card--hidden" transition={{ duration: 0.22 }}>
      <div className="card__inner" />
    </motion.div>
  );
}
