/**
 * Read-only look at a deck before playing it: commander, colour identity,
 * curve, and every card grouped by type. Clicking a card shows it big with
 * its rules text. Not a builder — that is ADR-011's, on top of the card DB.
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { artOf } from '../../game/artRegistry';
import type { DeckBundle } from '../../game/deck';
import { deckCard, deckSections, manaCurve, type DeckEntry } from '../../game/deckGallery';
import { manaSymbols, pipClass, pipGlyph } from '../format';
import { Icon } from '../Icon';
import { ColorPips } from './DeckTile';
import { useFx } from './useFx';

export function ManaCurve({ curve, compact = false }: { curve: number[]; compact?: boolean }) {
  const peak = Math.max(1, ...curve);
  return (
    <div className={`manacurve${compact ? ' manacurve--compact' : ''}`} aria-label="Curva de mana">
      {curve.map((n, i) => (
        <div key={i} className="manacurve__col" title={`${n} carta${n === 1 ? '' : 's'} de valor ${i === 7 ? '7+' : i}`}>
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

function CardDetail({ entry }: { entry: DeckEntry }) {
  const face = entry.def.faces[0];
  const src = entryArt(entry);
  const cost = manaSymbols(face?.manaCost);
  const manualText = face?.script?.manualText ?? [];
  return (
    <aside className="deckviewer__detail">
      {src ? <img className="deckviewer__detail-img" src={src} alt={entry.def.name} /> : <div className="deckviewer__detail-img deckviewer__detail-img--blank">{entry.def.name}</div>}
      <div className="deckviewer__detail-head">
        <strong>{face?.name ?? entry.def.name}</strong>
        {cost.length > 0 && (
          <span className="deckviewer__cost">
            {cost.map((s, i) => (
              <i key={i} className={pipClass(s)}>
                {pipGlyph(s)}
              </i>
            ))}
          </span>
        )}
      </div>
      {face?.typeLine && <div className="deckviewer__detail-type">{face.typeLine}</div>}
      {face?.oracleText && <p className="deckviewer__detail-text">{face.oracleText}</p>}
      {entry.manual && <span className="deckviewer__chip">papelão — você executa o efeito à mão</span>}
      {manualText.length > 0 && (
        <ul className="deckviewer__manual">
          {manualText.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      )}
    </aside>
  );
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
            <span className="deckviewer__eyebrow">Comandante</span>
            <h2 className="deckviewer__name">{card.name}</h2>
            <div className="deckviewer__facts">
              <ColorPips colors={card.colorIdentity} />
              <span>
                {card.stats.total} cartas · {card.stats.distinct} distintas · {card.stats.scripted} scriptadas
              </span>
            </div>
          </div>
          <div className="deckviewer__curve">
            <ManaCurve curve={curve} />
          </div>
          <button type="button" className="deckviewer__close btn-ghost" onClick={onClose} title="fechar (Esc)">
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
          {picked && <CardDetail entry={picked} />}
        </div>
      </div>
    </div>,
    document.body,
  );
}
