import { tr } from '../../i18n';
/**
 * Read-only look at a deck before playing it: commander, colour identity,
 * curve, and every card grouped by type. Clicking a card shows it big with
 * its rules text. Read-only: editing a deck is the workshop's (`Workshop.tsx`).
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { artOf } from '../../game/artRegistry';
import type { DeckBundle } from '../../game/deck';
import { deckCard, deckSections, manaCurve, type DeckEntry } from '../../game/deckGallery';
import { Icon } from '../Icon';
import { CardDetail } from './CardDetail';
import { ColorPips } from './DeckTile';
import { useFx } from './useFx';

export function ManaCurve({ curve, compact = false }: { curve: number[]; compact?: boolean }) {
  const peak = Math.max(1, ...curve);
  return (
    <div className={`manacurve${compact ? ' manacurve--compact' : ''}`} aria-label={tr("Curva de mana")}>
      {curve.map((n, i) => (
        <div key={i} className="manacurve__col" title={tr("{0} carta{1} de valor {2}", [n, n === 1 ? '' : 's', i === 7 ? '7+' : i])}>
          {!compact && <span className="manacurve__n">{n || ''}</span>}
          <span className="manacurve__bar" style={{ height: `${(n / peak) * 100}%` }} />
          <span className="manacurve__mv">{i === 7 ? '7+' : i}</span>
        </div>
      ))}
    </div>
  );
}

function entryArt(entry: DeckEntry): string | undefined {
  return artOf(entry.def.oracleId, 0, entry.printId);
}

export function DeckViewer({ bundle, onClose }: { bundle: DeckBundle; onClose: () => void }) {
  const fx = useFx();
  const card = useMemo(() => deckCard(bundle), [bundle]);
  const sections = useMemo(() => deckSections(bundle), [bundle]);
  const curve = useMemo(() => manaCurve(bundle), [bundle]);
  const [picked, setPicked] = useState<DeckEntry | null>(() => sections[0]?.entries[0] ?? null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // portalled: the front-door panels animate with transforms, which would
  // otherwise turn this fixed overlay into one positioned inside them
  return createPortal(
    <div className="history-overlay" onClick={onClose}>
      <div
        className={`history-overlay__panel deckviewer${fx.level === 'off' ? '' : ' is-popping'}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Deck ${bundle.name}`}
      >
        <header className="deckviewer__hero" style={card.heroArt ? { backgroundImage: `url("${card.heroArt}")` } : undefined}>
          <div className="deckviewer__hero-shade" />
          <div className="deckviewer__hero-body">
            <span className="deckviewer__eyebrow">{tr("Comandante")}</span>
            <h2 className="deckviewer__name">{card.name}</h2>
            <div className="deckviewer__facts">
              <ColorPips colors={card.colorIdentity} />
              <span>
                {card.stats.total}{' '}{tr("cartas ·")}{' '}{card.stats.distinct}{' '}{tr("distintas ·")}{' '}{card.stats.scripted}{' '}{tr("scriptadas")}</span>
            </div>
          </div>
          <div className="deckviewer__curve">
            <ManaCurve curve={curve} />
          </div>
          <button type="button" className="deckviewer__close btn-ghost" onClick={onClose} title={tr("fechar (Esc)")}>
            <Icon icon={X} size={16} />
          </button>
        </header>
        <div className="deckviewer__main">
          <div className="deckviewer__list">
            {sections.map((section) => (
              <section key={section.key} className="deckviewer__section">
                <h3 className="deckviewer__section-title">
                  {section.label} <span>{section.count}</span>
                </h3>
                <div className="deckviewer__grid">
                  {section.entries.map((entry) => {
                    const src = entryArt(entry);
                    const isPicked = picked?.def.oracleId === entry.def.oracleId;
                    return (
                      <button
                        key={entry.def.oracleId}
                        type="button"
                        className={`deckviewer__card${isPicked ? ' is-picked' : ''}${entry.manual ? ' is-manual' : ''}`}
                        onClick={() => setPicked(entry)}
                        title={entry.def.name}
                      >
                        {src ? <img src={src} alt={entry.def.name} loading="lazy" decoding="async" draggable={false} /> : <span className="deckviewer__card-name">{entry.def.name}</span>}
                        {entry.count > 1 && <span className="deckviewer__count">×{entry.count}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
          {picked && <CardDetail def={picked.def} name={picked.def.name} art={entryArt(picked)} manual={picked.manual} />}
        </div>
      </div>
    </div>,
    document.body,
  );
}
