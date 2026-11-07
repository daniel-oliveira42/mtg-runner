import { tr } from '../i18n';
/**
 * The token window (polimento 1.4b, §4.3), behind N, the kit's "Nova ficha…"
 * and a card's "Criar ficha…": pick a token, say how many and for whom, Enter.
 *
 * The rows are suggestions, not a hand-made list (D4): the tokens of the card
 * the window was opened from (its script), the tokens your deck makes
 * (`DeckBundle.tokens`, deckTokens.ts) and the ones you made lately on this
 * device (recentTokens.ts). The search above them looks through every token
 * the card database knows (tokenCatalog.ts), for what the deck import missed;
 * a letter typed in the quantity field moves there, and typing picks the best
 * match, so "N, wick, Enter" makes a Wicked and "N, 3, Enter" still makes three
 * of the first suggestion. The free form
 * is always there for anything else.
 * A chip only picks — the quantity field takes the focus, so "N, click, 3,
 * Enter" makes three; a double click makes the quantity at once.
 *
 * The macro editor opens it to pick a token instead of making one (`onPick`),
 * and at the table "Guardar como macro" turns the pick into a macro.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { collectTokenSpecs, COLORS, tokenOracleId, type EmblemSpec, type ObjectId, type PlayerView, type Seat, type TokenSpec } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { artOf } from '../game/artRegistry';
import { loadRecentTokens, rememberToken } from '../game/recentTokens';
import { loadTokenCatalog, searchTokens, tokenCatalogNow, type CatalogToken } from '../game/tokenCatalog';
import { choosingTargets } from './CardActions';
import { menuCard } from './CardMenu';
import { Dialog } from './Dialog';
import { EmblemChip } from './EmblemArt';
import { pipClass, pipGlyph } from './format';
import { KEYWORD_LABEL } from './statusItems';
import {
  EMPTY_FREE_TOKEN,
  FORM_KEYWORDS,
  freeTokenSpec,
  isCreatureKind,
  KIND_LABEL,
  TOKEN_KINDS,
  tokenDetail,
  tokenTitle,
  type FreeToken,
  type TokenKind,
} from './tokenForm';

/** Where the window was opened from: a card's menu brings that card's tokens and controller. */
export interface TokenDialogOpen {
  fromCard?: ObjectId;
}

const MAX_COUNT = 99;

type Row = { key: 'search' | 'card' | 'deck' | 'recent'; title: string; specs: TokenSpec[] };
type CatalogState = CatalogToken[] | 'loading' | 'failed' | null;
type Pick = { row: Row['key'] | 'emblem'; index: number } | 'free';

export function TokenDialog({
  table,
  view,
  deckTokens,
  deckEmblems = [],
  open,
  onClose,
  onPick,
  onSaveAsMacro,
}: {
  table: Table;
  view: PlayerView;
  deckTokens: readonly TokenSpec[];
  deckEmblems?: readonly EmblemSpec[];
  open: TokenDialogOpen;
  onClose: () => void;
  /** picking for a macro: nothing is made, the token and count go back */
  onPick?: (token: TokenSpec, count: number) => void;
  /** the table's "Guardar como macro": the token and count become a macro */
  onSaveAsMacro?: (token: TokenSpec, count: number) => void;
}) {
  const you = table.youSeat;
  const alive = view.players.filter((p) => !p.lost);
  const card = open.fromCard !== undefined ? menuCard(view, open.fromCard) : undefined;
  const [recents] = useState(loadRecentTokens);
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<CatalogState>(tokenCatalogNow);
  const searching = query.trim() !== '';
  const found = useMemo(() => (searching && Array.isArray(catalog) ? searchTokens(catalog, query).map((t) => t.spec) : []), [searching, catalog, query]);

  const rows = useMemo(() => {
    const def = card ? view.defs[card.oracleId] : undefined;
    const fromCard = def ? collectTokenSpecs(def) : [];
    const all: Row[] = [
      { key: 'search', get title() { return tr("Busca"); }, specs: found },
      { key: 'card', get title() { return tr("Desta carta"); }, specs: fromCard },
      { key: 'deck', get title() { return tr("Do seu deck"); }, specs: [...deckTokens] },
      { key: 'recent', get title() { return tr("Recentes"); }, specs: recents },
    ];
    return all.filter((r) => r.specs.length > 0);
  }, [found, card, view.defs, deckTokens, recents]);

  const [pick, setPick] = useState<Pick>(() => (rows[0] ? { row: rows[0].key, index: 0 } : 'free'));
  const search = (text: string) => {
    setQuery(text);
    if (catalog === null || catalog === 'failed') {
      setCatalog('loading');
      loadTokenCatalog().then(setCatalog, () => setCatalog('failed'));
    }
  };
  // typing picks the best match, so Enter makes it; clearing the search lets go of it
  useEffect(() => {
    if (found.length > 0) {
      setPick({ row: 'search', index: 0 });
      return;
    }
    setPick((p) => {
      if (p === 'free' || p.row !== 'search') return p;
      const first = rows.find((r) => r.key !== 'search');
      return first ? { row: first.key, index: 0 } : 'free';
    });
    // only a new result list moves the pick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found]);
  const [free, setFree] = useState<FreeToken>(EMPTY_FREE_TOKEN);
  const [count, setCount] = useState('1');
  const startController = card && alive.some((p) => p.seat === card.controller) ? card.controller : you;
  const [controller, setController] = useState<Seat>(startController);
  const countRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // after the Dialog focuses its panel (a child's effect runs first): typing a number and Enter makes the picked token
  useEffect(() => {
    countRef.current?.focus();
    countRef.current?.select();
  }, []);

  const spec = pick === 'free' ? freeTokenSpec(free) : (rows.find((r) => r.key === pick.row)?.specs[pick.index] ?? null);
  const selectedEmblem = pick !== 'free' && pick.row === 'emblem' ? deckEmblems[pick.index] : null;
  const n = /^\d+$/.test(count.trim()) ? Number(count.trim()) : NaN;
  const amount = Number.isInteger(n) && n >= 1 && n <= MAX_COUNT ? n : null;
  const locked = !onPick && (choosingTargets(table) || !view.players[you]?.manualAllowed || !!view.over);

  const create = (token: TokenSpec | null = spec, emblem: EmblemSpec | null = selectedEmblem ?? null) => {
    if (onPick) {
      if (token && amount !== null) onPick(token, amount);
      return;
    }
    if ((!token && !emblem) || amount === null || locked) return;
    if (emblem) {
      for (let i = 0; i < amount; i++) table.act({ type: 'manual.createEmblem', seat: you, ...emblem, ...(controller !== you ? { controller } : {}) });
    } else if (token) {
      table.act({ type: 'manual.createToken', seat: you, token, ...(amount > 1 ? { count: amount } : {}), ...(controller !== you ? { controller } : {}) });
      rememberToken(token);
    }
    onClose();
  };

  const editFree = (patch: Partial<FreeToken>) => {
    setFree((f) => ({ ...f, ...patch }));
    setPick('free');
  };
  const toggle = <T,>(list: readonly T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const creature = isCreatureKind(free.kind);

  return (
    <Dialog title={onPick ? tr("Ficha da macro") : tr("Nova ficha")} eyebrow={onPick ? tr("Macros") : tr("Fichas · N")} width="wide" className="token-modal" onClose={onClose}>
      {locked && <div className="manual__warn">{tr("Indisponível enquanto você escolhe — termine a decisão primeiro")}</div>}
      <form
        className="tokens"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <fieldset className="tokens__fields" disabled={locked}>
          <label className="tokens__search">
            <span>{tr("Buscar ficha")}</span>
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={tr("nome, subtipo ou P/T — Wicked, Soldier, 2/2")}
              aria-label={tr("Buscar ficha")}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {searching && found.length === 0 && (
            <p className="tokens__empty">
              {catalog === 'loading' ? tr("Carregando as fichas…") : catalog === 'failed' ? tr("Não deu para carregar a lista de fichas. Tente de novo.") : tr("Nenhuma ficha com esse nome. Descreva abaixo, em Livre.")}
            </p>
          )}
          {rows.map((row) => (
            <TokenRow key={row.key} title={row.title}>
              {row.specs.map((s, index) => {
                const on = pick !== 'free' && pick.row === row.key && pick.index === index;
                return (
                  <TokenChip
                    key={`${tokenOracleId(s)}-${index}`}
                    spec={s}
                    on={on}
                    onPick={() => {
                      setPick({ row: row.key, index });
                      countRef.current?.focus();
                      countRef.current?.select();
                    }}
                    onMake={() => create(s, null)}
                  />
                );
              })}
            </TokenRow>
          ))}
          {!onPick && deckEmblems.length > 0 && <TokenRow title={tr("Emblemas do seu deck")}>
            {deckEmblems.map((e, index) => <EmblemChip key={e.artId ?? `${e.name}-${index}`} spec={e} on={pick !== 'free' && pick.row === 'emblem' && pick.index === index}
              onPick={() => { setPick({ row: 'emblem', index }); countRef.current?.focus(); countRef.current?.select(); }} onMake={() => create(null, e)} />)}
          </TokenRow>}
          {!searching && rows.length === 0 && deckEmblems.length === 0 && <p className="tokens__empty">{tr("Nenhuma sugestão do seu deck ainda. Descreva a ficha abaixo.")}</p>}

          <TokenRow title={tr("Livre")} free on={pick === 'free'}>
            <div className="tokens__free">
              <label className="tokens__field tokens__field--name">
                <span>{tr("nome")}</span>
                <input value={free.name} placeholder={parseHint(free)} onChange={(e) => editFree({ name: e.target.value })} onFocus={() => setPick('free')} />
              </label>
              <label className="tokens__field">
                <span>{tr("tipo")}</span>
                <select value={free.kind} onChange={(e) => editFree({ kind: e.target.value as TokenKind })} onFocus={() => setPick('free')}>
                  {TOKEN_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="tokens__field tokens__field--pt">
                <span>{tr("P/T")}</span>
                <input inputMode="numeric" aria-label={tr("poder")} disabled={!creature} value={creature ? free.power : ''} onChange={(e) => editFree({ power: e.target.value })} onFocus={() => setPick('free')} />
                <b>/</b>
                <input inputMode="numeric" aria-label={tr("resistência")} disabled={!creature} value={creature ? free.toughness : ''} onChange={(e) => editFree({ toughness: e.target.value })} onFocus={() => setPick('free')} />
              </label>
              <label className="tokens__field tokens__field--subtypes">
                <span>{tr("subtipos")}</span>
                <input value={free.subtypes} placeholder="Human Soldier" onChange={(e) => editFree({ subtypes: e.target.value })} onFocus={() => setPick('free')} />
              </label>
              <div className="tokens__field" role="group" aria-label={tr("cores")}>
                <span>{tr("cores")}</span>
                <span className="tokens__colors">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`tokens__color ${free.colors.includes(c) ? 'is-on' : ''}`}
                      aria-pressed={free.colors.includes(c)}
                      onClick={() => editFree({ colors: toggle(free.colors, c) })}
                    >
                      <span className={pipClass(c)}>{pipGlyph(c)}</span>
                    </button>
                  ))}
                </span>
              </div>
              <div className="tokens__field tokens__field--keywords" role="group" aria-label={tr("habilidades")}>
                <span>{tr("habilidades")}</span>
                <span className="tokens__keywords">
                  {FORM_KEYWORDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={free.keywords.includes(k) ? 'is-on' : ''}
                      aria-pressed={free.keywords.includes(k)}
                      onClick={() => editFree({ keywords: toggle(free.keywords, k) })}
                    >
                      {KEYWORD_LABEL[k]}
                    </button>
                  ))}
                </span>
              </div>
            </div>
          </TokenRow>

          <div className="tokens__foot">
            <label className="tokens__field tokens__field--count">
              <span>{tr("Quantidade")}</span>
              <input
                ref={countRef}
                inputMode="numeric"
                value={count}
                onChange={(e) => setCount(e.target.value)}
                onKeyDown={(e) => {
                  // a quantity is digits: a letter starts a search instead
                  if (e.key.length !== 1 || !/\p{L}/u.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
                  e.preventDefault();
                  search(query + e.key);
                  searchRef.current?.focus();
                }}
              />
            </label>
            {!onPick && alive.length > 1 && (
              <label className="tokens__field">
                <span>{tr("Controlador")}</span>
                <select value={controller} onChange={(e) => setController(Number(e.target.value) as Seat)}>
                  {alive.map((p) => (
                    <option key={p.seat} value={p.seat}>
                      {p.seat === you ? tr("Você") : p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="tokens__what">{selectedEmblem?.name ?? (spec ? tokenTitle(spec) : tr("Escolha uma ficha ou dê um nome"))}</span>
            {onSaveAsMacro && (
              <button
                type="button"
                className="btn-ghost"
                disabled={!spec || amount === null}
                title={tr("Uma tecla ou um clique no kit cria esta ficha nesta quantidade")}
                onClick={() => spec && amount !== null && onSaveAsMacro(spec, amount)}
              >{tr("Guardar como macro")}</button>
            )}
            <button type="submit" className="tokens__create" data-tutorial="token-create" disabled={(!spec && !selectedEmblem) || amount === null}>
              {onPick ? tr("Usar na macro") : amount !== null && amount > 1 ? tr("Criar {0}", [amount]) : tr("Criar")} <kbd>⏎</kbd>
            </button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}

/** What the token will be called when the name is left empty. */
function parseHint(free: FreeToken): string {
  return freeTokenSpec({ ...free, name: '' })?.name ?? tr("ou deixe vazio e use os subtipos");
}

function TokenRow({ title, free, on, children }: { title: string; free?: boolean; on?: boolean; children: ReactNode }) {
  return (
    <section className={`tokens__row ${free ? 'tokens__row--free' : ''} ${on ? 'is-on' : ''}`.trim()}>
      <h3 className="manual__title">{title}</h3>
      <div className="tokens__chips">{children}</div>
    </section>
  );
}

function TokenChip({ spec, on, onPick, onMake }: { spec: TokenSpec; on: boolean; onPick: () => void; onMake: () => void }) {
  const art = artOf(tokenOracleId(spec));
  const detail = tokenDetail(spec);
  const full = [tokenTitle(spec), spec.subtypes.join(' '), detail].filter(Boolean).join(' · ');
  return (
    <button type="button" className={`token-chip ${on ? 'is-on' : ''}`} aria-pressed={on} title={full} onClick={onPick} onDoubleClick={onMake}>
      {art ? <img className="token-chip__art" src={art} alt="" loading="lazy" draggable={false} /> : <span className="token-chip__art token-chip__art--none" aria-hidden />}
      <span className="token-chip__text">
        <span className="token-chip__name">
          {tokenTitle(spec)}
          {spec.colors.map((c) => (
            <span key={c} className={pipClass(c)}>
              {pipGlyph(c)}
            </span>
          ))}
        </span>
        {detail && <span className="token-chip__detail">{detail}</span>}
      </span>
    </button>
  );
}
