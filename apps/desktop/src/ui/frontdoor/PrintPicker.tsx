import { tr } from '../../i18n';
/**
 * Picking the printing a workshop card wears. The printings come straight
 * from Scryfall in the browser; the choice lives on the deck's list line, so
 * nothing about it is stored anywhere but the deck itself.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import type { PrintHint } from '@mtg-runner/cards/decklist';
import { samePrint } from '../../game/deckBuild';
import { scryfall, type CardPrinting } from '../../game/scryfallClient';
import { Icon } from '../Icon';

export function PrintPicker({
  name,
  current,
  onPick,
  onClose,
}: {
  name: string;
  /** the printing the card shows now */
  current?: PrintHint;
  onPick: (printing: CardPrinting) => void;
  onClose: () => void;
}) {
  const [printings, setPrintings] = useState<CardPrinting[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    scryfall
      .prints(name)
      .then((p) => {
        if (live) setPrintings(p);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : tr("A busca falhou."));
      });
    return () => {
      live = false;
    };
  }, [name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // portalled for the same reason as the deck viewer: the front door's
  // transformed panels would trap a fixed overlay inside them
  return createPortal(
    <div className="history-overlay" onClick={onClose}>
      <div className="history-overlay__panel printpicker" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={tr("Arte de {0}", [name])}>
        <div className="history-overlay__head">
          <span>{tr("Arte de {0}", [name])}</span>
          <button type="button" onClick={onClose} title={tr("fechar")}>
            <Icon icon={X} size={14} />
          </button>
        </div>
        <div className="printpicker__body">
          {error ? <p className="builder__error">{error}</p> : null}
          {!printings && !error ? (
            <p className="printpicker__status">
              <Icon icon={Loader2} size={14} className="builder__spin" /> {tr("Buscando impressões…")}
            </p>
          ) : null}
          {printings && printings.length === 0 ? <p className="printpicker__status">{tr("Nenhuma impressão em papel encontrada.")}</p> : null}
          {printings && printings.length > 0 ? (
            <div className="printpicker__grid">
              {printings.map((p) => {
                const picked = samePrint(current, p);
                return (
                  <button
                    key={`${p.set}/${p.number}`}
                    type="button"
                    className={`printpicker__option${picked ? ' is-picked' : ''}`}
                    onClick={() => onPick(p)}
                    aria-pressed={picked}
                    title={`${p.setName}${p.released ? ` · ${p.released.slice(0, 4)}` : ''}`}
                  >
                    <img src={p.image} alt="" loading="lazy" decoding="async" draggable={false} />
                    <span className="printpicker__label">
                      {p.set} {p.number}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
