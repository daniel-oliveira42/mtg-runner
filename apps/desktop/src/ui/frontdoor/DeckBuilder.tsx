import { tr } from '../../i18n';
/**
 * Editing one workshop deck: Scryfall search on the left, the list and what
 * it adds up to on the right. Every change is a pure `deckBuild` step handed
 * up through `onChange`; the curves and warnings are derived on render, so
 * they follow each edit. Quantity controls follow the singleton exceptions.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Color } from '@mtg-runner/engine';
import { Copy, Crown, Images, Loader2, Minus, Monitor, Save, Plus, Search, Trash2, Undo2 } from 'lucide-react';
import {
  addCard,
  buildCurve,
  buildSections,
  canBeCommander,
  colorPips,
  commanderIdentity,
  deckSize,
  deckWarnings,
  ignoresSingleton,
  keyOf,
  mergeMeta,
  metaOf,
  needsMeta,
  removeCard,
  setCommander,
  setCount,
  setPrint,
  toDecklistText,
  unsetCommander,
  COMMANDER_DECK_SIZE,
  MAX_COMMANDERS,
  type BuildDeck,
  type CardMeta,
} from '../../game/deckBuild';
import { scryfall, type CollectionRequest } from '../../game/scryfallClient';
import { Icon } from '../Icon';
import { ColorPips } from './DeckTile';
import { GoldfishButton } from '../GoldfishButton';
import { ManaCurve } from './DeckViewer';
import { CostSymbols, PipBreakdown } from './PipBreakdown';
import { PrintPicker } from './PrintPicker';

const SEARCH_DEBOUNCE_MS = 250;

/** What happened to the last thing removed, so "Desfazer" can put it back where it was. */
interface Removed {
  before: BuildDeck;
  name: string;
}

function useSearch(query: string, identity: Color[] | null) {
  const [results, setResults] = useState<CardMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idKey = identity?.join('') ?? '*';
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setError(null);
      setBusy(false);
      return;
    }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      scryfall
        .search(q, identity)
        .then((r) => {
          if (!live) return;
          setResults(r);
          setError(null);
        })
        .catch((e: unknown) => {
          if (live) setError(e instanceof Error ? e.message : tr("A busca falhou."));
        })
        .finally(() => {
          if (live) setBusy(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `identity` is read through its key: a fresh array with the same colors is the same search
  }, [query, idKey]);
  return { results, busy, error };
}

export function DeckBuilder({
  deck,
  onChange,
  onGoldfish,
  onSave,
  dirty,
  saveFailed = false,
}: {
  deck: BuildDeck;
  onChange: (next: BuildDeck) => void;
  onSave: () => void;
  dirty: boolean;
  saveFailed?: boolean;
  /** goldfish this deck (prepareGoldfish); resolves to an error to show, or null once the table opens */
  onGoldfish: (deck: BuildDeck) => Promise<{ error: string; missing?: string[] } | null>;
}) {
  const [query, setQuery] = useState('');
  const identity = useMemo(() => commanderIdentity(deck), [deck]);
  const [anyColor, setAnyColor] = useState(false);
  const search = useSearch(query, anyColor ? null : identity);
  const [preview, setPreview] = useState<CardMeta | null>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState<{ error: string; missing?: string[] } | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [commanderLimitWarning, setCommanderLimitWarning] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);

  // `onChange` from a parent re-render must not restart the hydration below
  const deckRef = useRef(deck);
  deckRef.current = deck;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const size = deckSize(deck);
  // the table's command zone would sit empty: no saving or playing a deck without one
  const noCommander = deck.commanders.length === 0;
  const curve = useMemo(() => buildCurve(deck), [deck]);
  const pips = useMemo(() => colorPips(deck), [deck]);
  const sections = useMemo(() => buildSections(deck), [deck]);
  const warnings = useMemo(() => deckWarnings(deck), [deck]);

  // A pasted list arrives with names only: ask Scryfall once for whatever it
  // lacks, and for the printing a line names when the art shows another one.
  const missingKey = useMemo(
    () =>
      JSON.stringify(
        [...deck.commanders, ...deck.cards]
          .filter((c) => needsMeta(deck, c))
          .map((c): CollectionRequest => (c.print ? { name: c.name, print: c.print } : { name: c.name })),
      ),
    [deck],
  );
  const triedHydrate = useRef(new Set<string>());
  useEffect(() => {
    if (missingKey === '[]' || triedHydrate.current.has(missingKey)) return;
    triedHydrate.current.add(missingKey);
    let live = true;
    setHydrating(true);
    scryfall
      .collection(JSON.parse(missingKey) as CollectionRequest[])
      .then(({ found }) => {
        if (live && found.length) onChangeRef.current(mergeMeta(deckRef.current, found, Date.now()));
      })
      .catch(() => {
        /* offline: the warning about cards without data stays up */
      })
      .finally(() => {
        if (live) setHydrating(false);
      });
    return () => {
      live = false;
      // a cancelled run (StrictMode's double mount, a quick edit) must not
      // count as tried, or its answer is dropped and nothing asks again
      triedHydrate.current.delete(missingKey);
    };
  }, [missingKey]);

  const edit = (next: BuildDeck) => {
    setPlayError(null);
    setCommanderLimitWarning(false);
    deckRef.current = next;
    onChange(next);
  };

  const add = (m: CardMeta) => {
    const current = deckRef.current;
    const present = [...current.cards, ...current.commanders].some((c) => keyOf(c.name) === keyOf(m.name));
    if (present && !ignoresSingleton(m)) return;
    edit(addCard(current, m, Date.now()));
  };
  const adjustCount = (name: string, delta: number) => {
    const current = deckRef.current;
    const count = current.cards.find((c) => keyOf(c.name) === keyOf(name))?.count ?? 0;
    edit(setCount(current, name, count + delta, Date.now()));
  };
  const makeCommander = (card: CardMeta | { name: string }) => {
    if (deck.commanders.some((c) => keyOf(c.name) === keyOf(card.name))) return;
    if (deck.commanders.length >= MAX_COMMANDERS) {
      setCommanderLimitWarning(true);
      return;
    }
    edit(setCommander(deck, card, Date.now()));
  };
  const remove = (name: string) => {
    setRemoved({ before: deck, name });
    edit(removeCard(deck, name, Date.now()));
  };
  const undo = () => {
    if (!removed) return;
    edit({ ...removed.before, updatedAt: Date.now() });
    setRemoved(null);
  };

  useEffect(() => {
    if (!removed) return;
    const t = setTimeout(() => setRemoved(null), 10_000);
    return () => clearTimeout(t);
  }, [removed]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toDecklistText(deck));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setPlayError({ get error() { return tr("O navegador não deixou copiar. Selecione a lista à mão."); } });
    }
  };

  const goldfish = async () => {
    setPlaying(true);
    setPlayError(null);
    try {
      const failed = await onGoldfish(deck);
      if (failed) setPlayError(failed);
    } finally {
      setPlaying(false);
    }
  };

  const countIn = (name: string): number => deck.cards.find((c) => keyOf(c.name) === keyOf(name))?.count ?? 0;
  const isCommander = (name: string) => deck.commanders.some((c) => keyOf(c.name) === keyOf(name));
  const defaultPreview = [...deck.commanders, ...deck.cards].map((c) => metaOf(deck, c.name)).find((m) => m?.image);
  const shownPreview = preview ?? search.results[0] ?? defaultPreview ?? null;

  return (
    <div className="builder">
      <section className="builder__search" aria-label={tr("Buscar cartas")}>
        <h2 className="builder__search-title">{tr("Adicionar cartas")}</h2>
        <label className="builder__query">
          <Icon icon={Search} size={14} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("Buscar no Scryfall: nome, t:creature, o:draw…")}
            autoFocus
          />
          {search.busy ? <Icon icon={Loader2} size={14} className="builder__spin" /> : null}
        </label>
        <div className="builder__filter">
          {identity ? (
            <label>
              <input type="checkbox" checked={anyColor} onChange={(e) => setAnyColor(e.target.checked)} />{' '}{tr("mostrar fora da identidade")}{' '}<ColorPips colors={identity} />
            </label>
          ) : (
            <span>{tr("Escolha um comandante para filtrar pela identidade de cor.")}</span>
          )}
        </div>
        {query.trim().length < 2 ? (
          <div className="builder__search-guide">
            <p>{tr("Busque pelo nome ou use um filtro rápido.")}</p>
            <div className="builder__quick-filters">
              <button type="button" onClick={() => setQuery('t:creature')}>{tr("Criaturas")}</button>
              <button type="button" onClick={() => setQuery('t:land')}>{tr("Terrenos")}</button>
              <button type="button" onClick={() => setQuery('o:draw')}>{tr("Compra de cartas")}</button>
            </div>
          </div>
        ) : null}
        {search.error ? <p className="builder__error">{search.error}</p> : null}
        {query.trim().length >= 2 ? <ul className="builder__results">
          {search.results.map((m) => {
            const n = countIn(m.name) + (isCommander(m.name) ? 1 : 0);
            const alreadyInDeck = n > 0 && !ignoresSingleton(m);
            const off = !!identity && m.colorIdentity.some((c) => !identity.includes(c));
            return (
              <li key={m.name} className={`builder__result${off ? ' is-off' : ''}`} onMouseEnter={() => setPreview(m)}>
                {m.image ? <img src={m.image} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="builder__noimg" />}
                <span className="builder__result-text">
                  <strong>{m.name}</strong>
                  <span>{m.typeLine}</span>
                </span>
                <CostSymbols cost={m.manaCost} />
                <span className="builder__result-actions">
                  {canBeCommander(m) && !isCommander(m.name) ? (
                    <button type="button" className="btn-ghost btn--sm" onClick={() => makeCommander(m)} title={tr("Pôr como comandante")} aria-label={tr("Pôr {0} como comandante", [m.name])}>
                      <Icon icon={Crown} size={14} />
                    </button>
                  ) : null}
                  {alreadyInDeck ? <span className="builder__present">{tr("No deck")}</span> : (
                  <button type="button" className="btn-ghost btn--sm" onClick={() => add(m)} title={tr("Adicionar ao deck")} aria-label={tr("Adicionar {0} ao deck", [m.name])}>
                    <Icon icon={Plus} size={14} />
                    {n > 0 ? <span className="builder__incount">{n}</span> : null}
                  </button>
                  )}
                </span>
              </li>
            );
          })}
          {!search.busy && query.trim().length >= 2 && search.results.length === 0 && !search.error ? (
            <li className="builder__none">{tr("Nada encontrado.")}</li>
          ) : null}
        </ul> : null}
        {shownPreview?.image ? (
          <figure className="builder__preview">
            <img src={shownPreview.image} alt={shownPreview.name} draggable={false} />
          </figure>
        ) : null}
        <div className="builder__storage">
          <Icon icon={Monitor} size={16} />
          <div>
            <span className="builder__storage-title">{tr("Salvamento local")}</span>
            <p role="status" className={saveFailed ? 'is-error' : dirty ? 'is-pending' : 'is-saved'}>
              {saveFailed ? tr("Não deu para salvar. Suas alterações continuam no editor. Tente novamente.") : dirty ? tr("Alterações não salvas.") : tr("Salvo apenas neste navegador e neste dispositivo.")}
            </p>
            {dirty || saveFailed ? <p>{tr("Ao salvar, o deck fica apenas neste navegador e neste dispositivo.")}</p> : null}
          </div>
        </div>
      </section>

      <section className="builder__deck" aria-label={tr("O deck")}>
        <div className="builder__stats">
          <div className="builder__count">
            <strong className={size === COMMANDER_DECK_SIZE ? 'is-ok' : ''}>
              {size}/{COMMANDER_DECK_SIZE}
            </strong>
            <span>{tr("cartas")}</span>
            {identity ? <ColorPips colors={identity} /> : null}
          </div>
          <div className="builder__curve">
            <ManaCurve curve={curve.curve} />
            <span className="builder__avg">{tr("Média")}{' '}{curve.average.toFixed(2).replace('.', ',')}</span>
          </div>
          <PipBreakdown pips={pips} />
        </div>

        {commanderLimitWarning ? (
          <p className="builder__error" role="alert">{tr("O deck já tem 2 comandantes. Remova um deles antes de adicionar outro.")}</p>
        ) : null}

        {warnings.length ? (
          <ul className="builder__warnings">
            {warnings.map((w) => (
              <li key={w.kind} title={w.cards?.join('\n')}>
                {w.text}
                {w.kind === 'unknown' && hydrating ? tr(" Buscando…") : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p className="builder__allgood">{tr("Pronto para a mesa: 100 cartas, singleton, dentro da identidade.")}</p>
        )}

        <div className="builder__list">
          {sections.length === 0 ? <p className="builder__empty">{tr("Busque cartas à esquerda. Comece pelo comandante.")}</p> : null}
          {sections.map((section) => (
            <section key={section.key} className="builder__section">
              <h3 className="deckviewer__section-title">
                {section.label} <span>{section.count}</span>
              </h3>
              <ul>
                {section.rows.map((row) => {
                  const commander = section.key === 'commander';
                  const unlimited = ignoresSingleton(row.meta ?? { name: row.name });
                  return (
                    <li
                      key={row.name}
                      className={`builder__row${row.offIdentity ? ' is-off' : ''}${row.meta ? '' : ' is-unknown'}`}
                      onMouseEnter={() => row.meta && setPreview(row.meta)}
                    >
                      {commander || unlimited || row.count > 1 ? (
                      <span className={`builder__qty${!commander && unlimited ? ' builder__qty--stepper' : ' builder__qty--compact'}`}>
                        {commander ? (
                          <Icon icon={Crown} size={13} />
                        ) : unlimited ? (
                          <>
                            <button type="button" className="builder__qty-button" onClick={() => adjustCount(row.name, -1)} title={tr("Uma cópia a menos")} aria-label={tr("Remover uma cópia de {0}", [row.name])}>
                              <Icon icon={Minus} size={16} />
                            </button>
                            <span className="builder__qty-value">{row.count}</span>
                            <button type="button" className="builder__qty-button" onClick={() => adjustCount(row.name, 1)} title={tr("Uma cópia a mais")} aria-label={tr("Adicionar uma cópia de {0}", [row.name])}>
                              <Icon icon={Plus} size={16} />
                            </button>
                          </>
                        ) : <span className="is-warn" aria-label={tr("{0} cópias de {1}", [row.count, row.name])}>{row.count}×</span>}
                      </span>
                      ) : null}
                      <span className="builder__name">{row.name}</span>
                      {row.print ? <span className="builder__print">{row.print.set}{row.print.number ? ` ${row.print.number}` : ''}</span> : null}
                      <CostSymbols cost={row.meta?.manaCost} />
                      <span className="builder__row-actions">
                        {row.meta ? (
                          <button type="button" className="btn-ghost btn--sm" onClick={() => setPicking(row.name)} title={tr("Escolher arte")} aria-label={tr("Escolher arte de {0}", [row.name])}>
                            <Icon icon={Images} size={13} />
                          </button>
                        ) : null}
                        {!commander && !unlimited && row.count > 1 ? (
                          <button type="button" className="btn-ghost btn--sm builder__keep-one" onClick={() => edit(setCount(deckRef.current, row.name, 1, Date.now()))} aria-label={tr("Manter só uma cópia de {0}", [row.name])}>{tr("Manter só uma")}</button>
                        ) : null}
                        {commander ? (
                          <button type="button" className="btn-ghost btn--sm" onClick={() => edit(unsetCommander(deck, row.name, Date.now()))} title={tr("Tirar do comando (volta para o deck)")}>{tr("Tirar do comando")}</button>
                        ) : (
                          <button
                            type="button"
                            className={`btn-ghost btn--sm${row.meta && canBeCommander(row.meta) ? ' is-able' : ''}`}
                            onClick={() => makeCommander(row.meta ?? { name: row.name })}
                            title={tr("Pôr como comandante")}
                            aria-label={tr("Pôr {0} como comandante", [row.name])}
                          >
                            <Icon icon={Crown} size={13} />
                          </button>
                        )}
                        <button type="button" className="btn-ghost btn--sm" onClick={() => remove(row.name)} title={tr("Tirar do deck")} aria-label={tr("Remover {0} do deck", [row.name])}>
                          <Icon icon={Trash2} size={13} />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        {picking ? (
          <PrintPicker
            name={picking}
            current={metaOf(deck, picking)?.print}
            onClose={() => setPicking(null)}
            onPick={(printing) => {
              const next = setPrint(deckRef.current, picking, printing, Date.now());
              edit(next);
              setPreview(metaOf(next, picking) ?? null);
              setPicking(null);
            }}
          />
        ) : null}

        {removed ? (
          <div className="builder__toast" role="status">
            {removed.name}{tr("saiu do deck.")}<button type="button" className="btn-ghost btn--sm" onClick={undo}>
              <Icon icon={Undo2} size={13} />{tr("Desfazer")}</button>
          </div>
        ) : null}

        {playError ? (
          <div className="builder__error" role="alert">
            {playError.error}
            {playError.missing ? (
              <ul>
                {playError.missing.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {noCommander && size > 0 ? (
          <p className="builder__hint" role="status">{tr("Escolha um comandante para salvar ou jogar Goldfish.")}</p>
        ) : null}

        <footer className="builder__actions">
          <button type="button" className="btn-ghost" onClick={copy}>
            <Icon icon={Copy} size={14} /> {copied ? tr("Copiada!") : tr("Copiar lista")}
          </button>
          <span className="builder__spacer" />
          <GoldfishButton disabled={size === 0 || noCommander} onStart={goldfish} />
          <button type="button" className="btn-hero btn-hero--sm" disabled={playing || !dirty || noCommander} onClick={onSave}>
            <Icon icon={Save} size={14} />{tr("Salvar")}</button>
        </footer>
      </section>
    </div>
  );
}
