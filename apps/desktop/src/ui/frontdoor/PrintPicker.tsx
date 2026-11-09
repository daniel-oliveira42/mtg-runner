import { tr } from '../../i18n';
/**
 * Picking the printing a workshop card wears. The printings come straight
 * from Scryfall in the browser; the choice lives on the deck's list line, so
 * nothing about it is stored anywhere but the deck itself. A search field on
 * top narrows the grid to a set — by name, code or year — for cards printed
 * in dozens of sets.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Search, X } from 'lucide-react';
import type { PrintHint } from '@mtg-runner/cards/decklist';
import { samePrint } from '../../game/deckBuild';
import { filterPrintings, scryfall, type CardPrinting } from '../../game/scryfallClient';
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
  /** a basic land arrives page by page; the grid shows what came while the rest loads */
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const shown = useMemo(() => (printings ? filterPrintings(printings, query) : null), [printings, query]);
  const filtering = query.trim().length > 0;

  useEffect(() => {
    let live = true;
    scryfall
      .prints(name, (soFar) => {
        if (live) setPrintings(soFar);
      })
      .then((p) => {
        if (live) setPrintings(p);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : tr("A busca falhou."));
      })
      .finally(() => {
        if (live) setComplete(true);
      });
    return () => {
      live = false;
    };
  }, [name]);

  // Esc clears the search first, then closes; read through a ref so the
  // listener isn't re-attached on every keystroke
  const queryRef = useRef(query);
  queryRef.current = query;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (queryRef.current) setQuery('');
      else onClose();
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
        <div className="printpicker__search">
          <label className="builder__query">
            <Icon icon={Search} size={14} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("Buscar coleção: nome, código ou ano")}
              aria-label={tr("Buscar coleção: nome, código ou ano")}
              autoFocus
            />
            {printings && filtering ? (
              <span className="printpicker__count" aria-live="polite">
                {shown?.length ?? 0}/{printings.length}
              </span>
            ) : null}
            {printings && !complete ? (
              <span title={tr("Buscando impressões…")}>
                <Icon icon={Loader2} size={14} className="builder__spin" />
              </span>
            ) : null}
          </label>
        </div>
        <div className="printpicker__body">
          {error ? <p className="builder__error">{error}</p> : null}
          {!printings && !error ? (
            <p className="printpicker__status">
              <Icon icon={Loader2} size={14} className="builder__spin" /> {tr("Buscando impressões…")}
            </p>
          ) : null}
          {printings && complete && printings.length === 0 ? <p className="printpicker__status">{tr("Nenhuma impressão em papel encontrada.")}</p> : null}
          {printings && printings.length > 0 && shown?.length === 0 ? (
            <p className="printpicker__status">{complete ? tr("Nenhuma arte nessa coleção.") : tr("Buscando impressões…")}</p>
          ) : null}
          {shown && shown.length > 0 ? (
            <div className="printpicker__grid">
              {shown.map((p) => {
                const picked = samePrint(current, p);
                const year = p.released?.slice(0, 4);
                return (
                  <button
                    key={`${p.set}/${p.number}`}
                    type="button"
                    className={`printpicker__option${picked ? ' is-picked' : ''}`}
                    onClick={() => onPick(p)}
                    aria-pressed={picked}
                    title={`${p.setName}${year ? ` · ${year}` : ''}`}
                  >
                    <img src={p.image} alt="" loading="lazy" decoding="async" draggable={false} />
                    <span className="printpicker__label">
                      <span className="printpicker__set">{p.setName}</span>
                      <span className="printpicker__code">
                        {p.set} {p.number}
                        {year ? ` · ${year}` : ''}
                      </span>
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
