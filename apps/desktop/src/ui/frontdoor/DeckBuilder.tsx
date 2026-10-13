import { tr } from '../../i18n';
/**
 * Editing one workshop deck: Scryfall search on the left, the list and what
 * it adds up to on the right. Every change is a pure `deckBuild` step handed
 * up through `onChange`; the curves and warnings are derived on render, so
 * they follow each edit. Nothing here blocks a deck — warnings only.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Color } from '@mtg-runner/engine';
import { Copy, Crown, Fish, Loader2, Minus, Play, Plus, Search, Trash2, Undo2 } from 'lucide-react';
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
  removeCard,
  setCommander,
  setCount,
  toDecklistText,
  unsetCommander,
  COMMANDER_DECK_SIZE,
  type BuildDeck,
  type CardMeta,
} from '../../game/deckBuild';
import { scryfall } from '../../game/scryfallClient';
import { Icon } from '../Icon';
import { ColorPips } from './DeckTile';
import { ManaCurve } from './DeckViewer';
import { CostSymbols, PipBreakdown } from './PipBreakdown';

const SEARCH_DEBOUNCE_MS = 250;

export type PlayMode = 'goldfish' | 'bots';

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
  onPlay,
}: {
  deck: BuildDeck;
  onChange: (next: BuildDeck) => void;
  /** resolve on the edge and sit down with it; resolves to an error to show, or null once the table opens */
  onPlay: (deck: BuildDeck, mode: PlayMode) => Promise<{ error: string; missing?: string[] } | null>;
}) {
  const [query, setQuery] = useState('');
  const identity = useMemo(() => commanderIdentity(deck), [deck]);
  const [anyColor, setAnyColor] = useState(false);
  const search = useSearch(query, anyColor ? null : identity);
  const [preview, setPreview] = useState<CardMeta | null>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState<PlayMode | null>(null);
  const [playError, setPlayError] = useState<{ error: string; missing?: string[] } | null>(null);
  const [hydrating, setHydrating] = useState(false);

  // `onChange` from a parent re-render must not restart the hydration below
  const deckRef = useRef(deck);
  deckRef.current = deck;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const size = deckSize(deck);
  const curve = useMemo(() => buildCurve(deck), [deck]);
  const pips = useMemo(() => colorPips(deck), [deck]);
  const sections = useMemo(() => buildSections(deck), [deck]);
  const warnings = useMemo(() => deckWarnings(deck), [deck]);

  // A pasted list arrives with names only: ask Scryfall once for whatever it lacks.
  const missingKey = useMemo(
    () =>
      [...deck.commanders, ...deck.cards]
        .filter((c) => !metaOf(deck, c.name))
        .map((c) => c.name)
        .join('\n'),
    [deck],
  );
  const triedHydrate = useRef(new Set<string>());
  useEffect(() => {
    if (!missingKey || triedHydrate.current.has(missingKey)) return;
    triedHydrate.current.add(missingKey);
    let live = true;
    setHydrating(true);
    scryfall
      .collection(missingKey.split('\n'))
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
    onChange(next);
  };

  const add = (m: CardMeta) => edit(addCard(deck, m, Date.now()));
  const makeCommander = (card: CardMeta | { name: string }) => edit(setCommander(deck, card, Date.now()));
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

  const play = async (mode: PlayMode) => {
    setPlaying(mode);
    setPlayError(null);
    try {
      const failed = await onPlay(deck, mode);
      if (failed) setPlayError(failed);
    } finally {
      setPlaying(null);
    }
  };

  const countIn = (name: string): number => deck.cards.find((c) => keyOf(c.name) === keyOf(name))?.count ?? 0;
  const isCommander = (name: string) => deck.commanders.some((c) => keyOf(c.name) === keyOf(name));
  const shownPreview = preview ?? search.results[0] ?? null;

  return (
    <div className="builder">
      <section className="builder__search" aria-label={tr("Buscar cartas")}>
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
        {search.error ? <p className="builder__error">{search.error}</p> : null}
        <ul className="builder__results">
          {search.results.map((m) => {
            const n = countIn(m.name);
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
                    <button type="button" className="btn-ghost btn--sm" onClick={() => makeCommander(m)} title={tr("Pôr como comandante")}>
                      <Icon icon={Crown} size={14} />
                    </button>
                  ) : null}
                  <button type="button" className="btn-ghost btn--sm" onClick={() => add(m)} title={tr("Adicionar ao deck")}>
                    <Icon icon={Plus} size={14} />
                    {n > 0 ? <span className="builder__incount">{n}</span> : null}
                  </button>
                </span>
              </li>
            );
          })}
          {!search.busy && query.trim().length >= 2 && search.results.length === 0 && !search.error ? (
            <li className="builder__none">{tr("Nada encontrado.")}</li>
          ) : null}
        </ul>
        {shownPreview?.image ? (
          <figure className="builder__preview">
            <img src={shownPreview.image} alt={shownPreview.name} draggable={false} />
          </figure>
        ) : null}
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
                      <span className="builder__qty">
                        {commander ? (
                          <Icon icon={Crown} size={13} />
                        ) : (
                          <>
                            <button type="button" className="btn-ghost btn--sm" onClick={() => edit(setCount(deck, row.name, row.count - 1, Date.now()))} title={tr("Uma cópia a menos")}>
                              <Icon icon={Minus} size={12} />
                            </button>
                            <span className={row.count > 1 && !unlimited ? 'is-warn' : ''}>{row.count}</span>
                            <button type="button" className="btn-ghost btn--sm" onClick={() => edit(setCount(deck, row.name, row.count + 1, Date.now()))} title={tr("Uma cópia a mais")}>
                              <Icon icon={Plus} size={12} />
                            </button>
                          </>
                        )}
                      </span>
                      <span className="builder__name">{row.name}</span>
                      <CostSymbols cost={row.meta?.manaCost} />
                      <span className="builder__row-actions">
                        {commander ? (
                          <button type="button" className="btn-ghost btn--sm" onClick={() => edit(unsetCommander(deck, row.name, Date.now()))} title={tr("Tirar do comando (volta para o deck)")}>{tr("Tirar do comando")}</button>
                        ) : (
                          <button
                            type="button"
                            className={`btn-ghost btn--sm${row.meta && canBeCommander(row.meta) ? ' is-able' : ''}`}
                            onClick={() => makeCommander(row.meta ?? { name: row.name })}
                            title={tr("Pôr como comandante")}
                          >
                            <Icon icon={Crown} size={13} />
                          </button>
                        )}
                        <button type="button" className="btn-ghost btn--sm" onClick={() => remove(row.name)} title={tr("Tirar do deck")}>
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

        <footer className="builder__actions">
          <button type="button" className="btn-ghost" onClick={copy}>
            <Icon icon={Copy} size={14} /> {copied ? tr("Copiada!") : tr("Copiar lista")}
          </button>
          <span className="builder__spacer" />
          <button type="button" className="btn-ghost" disabled={!!playing || size === 0} onClick={() => play('goldfish')}>
            <Icon icon={playing === 'goldfish' ? Loader2 : Fish} size={14} className={playing === 'goldfish' ? 'builder__spin' : undefined} /> Goldfish
          </button>
          <button type="button" className="btn-hero btn-hero--sm" disabled={!!playing || size === 0} onClick={() => play('bots')}>
            <Icon icon={playing === 'bots' ? Loader2 : Play} size={14} className={playing === 'bots' ? 'builder__spin' : undefined} />{tr("Jogar contra bots")}</button>
        </footer>
      </section>
    </div>
  );
}
