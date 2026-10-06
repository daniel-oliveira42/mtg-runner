/**
 * Looking through a library (ADR-029), MTGA-style: a full-screen sheet of the
 * cards the engine granted to you, the legal ones lit, the rest faded, the card
 * under the pointer big at the side. The engine enumerated the candidates and
 * destinations; this only collects the picks and sends one Choice.
 *
 * Not keyed by decision id on purpose: another seat's manual action re-asks
 * the same session under a new id, and the picks in progress must survive it.
 */
import { Reorder } from 'motion/react';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import type { ArrangeDestination, Choice, DecisionRequest, ObjectId, ObjectView, PlayerView, SearchDestination } from '@mtg-runner/engine';
import { CardBox } from './CardBox';
import { CardSheet, SheetDetail, SheetFilter } from './CardSheet';
import { Icon } from './Icon';
import { matchesQuery, matchesType, typeBuckets, type TypeKey } from './cardFilter';
import { usePlateOf } from './frontdoor/seatPlate';
import { useFx } from './frontdoor/useFx';
import { usePromptPrimary } from './promptShortcuts';
import { artOf } from '../game/setup';

const SEARCH_LABEL: Record<SearchDestination, string> = {
  hand: 'mão',
  battlefield: 'campo',
  graveyard: 'cemitério',
  exile: 'exílio',
  top: 'topo',
};

const ARRANGE_LABEL: Record<ArrangeDestination, string> = {
  top: 'topo',
  bottom: 'fundo',
  graveyard: 'cemitério',
  exile: 'exílio',
  hand: 'mão',
};

function libraryCards(view: PlayerView, player: number, ids: ObjectId[]): ObjectView[] {
  const byId = new Map((view.zones[player]?.libraryRevealed ?? []).map((r) => [r.card.objectId, r.card]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

function Restore({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn-hero sheet__restore" onClick={onClick}>
      <Icon icon={Maximize2} size={14} /> {label}
    </button>
  );
}

type Pick = { to: SearchDestination; tapped: boolean };

export function LibrarySearchOverlay({
  p,
  view,
  decide,
  onHover,
}: {
  p: Extract<DecisionRequest, { kind: 'librarySearch' }>;
  view: PlayerView;
  decide: (c: Choice) => void;
  onHover?: (card: ObjectView) => void;
}) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState<TypeKey | null>(null);
  const [dest, setDest] = useState<SearchDestination>(p.destinations.includes('hand') ? 'hand' : p.destinations[0]!);
  const [tapped, setTapped] = useState(false);
  const [picks, setPicks] = useState<Map<ObjectId, Pick>>(new Map());
  const [shuffle, setShuffle] = useState(true);
  const [minimized, setMinimized] = useState(false);
  const [focus, setFocus] = useState<ObjectView | null>(null);
  const plateOf = usePlateOf(view);

  const cards = useMemo(() => libraryCards(view, p.player, p.cards), [view, p.player, p.cards]);
  const candidates = new Set(p.candidates);
  const livePicks = [...picks].filter(([id]) => candidates.has(id));

  const confirm = () =>
    decide({
      kind: 'librarySearch',
      picks: livePicks.map(([objectId, x]) => ({ objectId, to: x.to, ...(x.tapped ? { tapped: true } : {}) })),
      shuffle: p.mustShuffle || shuffle,
    });
  usePromptPrimary(minimized ? null : confirm);

  if (minimized) return <Restore label="Voltar à busca na biblioteca" onClick={() => setMinimized(false)} />;

  const shown = cards
    .filter((c) => matchesQuery(c, query) && matchesType(c, type))
    .sort((a, b) => Number(candidates.has(b.objectId)) - Number(candidates.has(a.objectId)) || a.name.localeCompare(b.name));

  const toggle = (id: ObjectId) => {
    if (!candidates.has(id)) return;
    const next = new Map(picks);
    if (next.has(id)) next.delete(id);
    else if (livePicks.length < p.max) next.set(id, { to: dest, tapped: dest === 'battlefield' && tapped });
    setPicks(next);
  };

  const plate = plateOf(p.player);
  const anyAmount = p.max === cards.length;
  const pips = anyAmount ? 0 : Math.min(p.max, 10);
  return (
    <CardSheet
      eyebrow={p.fromTop ? 'Topo da biblioteca' : 'Biblioteca'}
      title={plate.name}
      count={`${cards.length} cartas`}
      hue={p.player}
      art={plate.art}
      onMinimize={() => setMinimized(true)}
      footer={
        <>
          <span className="sheet__tally">
            {pips > 0 && (
              <span className="sheet__pips" aria-hidden>
                {Array.from({ length: pips }, (_, i) => (
                  <i key={i} className={i < livePicks.length ? 'is-on' : ''} />
                ))}
              </span>
            )}
            {livePicks.length}/{anyAmount ? 'qualquer' : p.max} escolhida{livePicks.length === 1 ? '' : 's'}
          </span>
          {!p.fromTop && (
            <label className="sheet__check">
              <input type="checkbox" checked={p.mustShuffle || shuffle} disabled={p.mustShuffle} onChange={(e) => setShuffle(e.target.checked)} />
              Embaralhar depois
            </label>
          )}
          <button type="button" className="btn-hero" onClick={confirm}>
            {livePicks.length ? 'Confirmar' : 'Não pegar nada'} <kbd>Enter</kbd>
          </button>
        </>
      }
    >
      <div className="sheet__main">
        <div className="sheet__pane">
          <div className="sheet__toolbar">
            <SheetFilter query={query} onQuery={setQuery} buckets={typeBuckets(cards)} type={type} onType={setType} autoFocus onEnter={confirm} />
            <div className="sheet__dests">
              <span className="sheet__hint">mandar para</span>
              <div className="sheet__seg" role="radiogroup" aria-label="Destino">
                {p.destinations.map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={dest === d} className={dest === d ? 'is-on' : ''} onClick={() => setDest(d)}>
                    {SEARCH_LABEL[d]}
                  </button>
                ))}
              </div>
              {dest === 'battlefield' && (
                <label className="sheet__check">
                  <input type="checkbox" checked={tapped} onChange={(e) => setTapped(e.target.checked)} /> Virada
                </label>
              )}
            </div>
          </div>
          <div className="sheet__grid">
            {shown.map((c) => {
              const pick = picks.get(c.objectId);
              const legal = candidates.has(c.objectId);
              return (
                <div
                  key={c.objectId}
                  className={['sheet__cell', pick ? 'is-picked' : '', legal ? 'is-legal' : 'is-out'].filter(Boolean).join(' ')}
                  onMouseEnter={() => setFocus(c)}
                >
                  <CardBox
                    card={c}
                    def={view.defs[c.oracleId]}
                    art={artOf(c.oracleId, 0, c.printId)}
                    layoutId={`lib-${c.cardId}`}
                    choosable={legal && !pick}
                    selected={!!pick}
                    dimmed={!legal}
                    onClick={legal ? () => toggle(c.objectId) : undefined}
                    onHover={onHover ? () => onHover(c) : undefined}
                  />
                  {pick && (
                    <span className="sheet__ribbon">
                      {SEARCH_LABEL[pick.to]}
                      {pick.tapped ? ' · virada' : ''}
                    </span>
                  )}
                </div>
              );
            })}
            {shown.length === 0 && <p className="sheet__empty">Nada com esse filtro</p>}
          </div>
        </div>
        <SheetDetail card={focus} view={view} />
      </div>
    </CardSheet>
  );
}

export function ArrangeTopOverlay({
  p,
  view,
  decide,
  onHover,
}: {
  p: Extract<DecisionRequest, { kind: 'arrangeTop' }>;
  view: PlayerView;
  decide: (c: Choice) => void;
  onHover?: (card: ObjectView) => void;
}) {
  const fx = useFx();
  const [order, setOrder] = useState<ObjectId[]>(p.cards);
  const [dest, setDest] = useState<Map<ObjectId, ArrangeDestination>>(new Map());
  const [minimized, setMinimized] = useState(false);
  const plateOf = usePlateOf(view);

  const live = [...order.filter((id) => p.cards.includes(id)), ...p.cards.filter((id) => !order.includes(id))];
  const destOf = (id: ObjectId): ArrangeDestination => dest.get(id) ?? (p.destinations.includes('top') ? 'top' : p.destinations[0]!);
  const confirm = () => decide({ kind: 'arrangeTop', placements: live.map((objectId) => ({ objectId, to: destOf(objectId) })) });
  usePromptPrimary(minimized ? null : confirm);

  if (minimized) return <Restore label="Voltar a organizar o topo" onClick={() => setMinimized(false)} />;

  const cards = libraryCards(view, p.player, p.cards);
  const byId = new Map(cards.map((c) => [c.objectId, c]));

  const move = (id: ObjectId, delta: -1 | 1) => {
    const i = live.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= live.length) return;
    const next = [...live];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setOrder(next);
  };

  const plate = plateOf(p.player);
  const counts = new Map<ArrangeDestination, number>();
  for (const id of live) counts.set(destOf(id), (counts.get(destOf(id)) ?? 0) + 1);
  return (
    <CardSheet
      eyebrow="Topo da biblioteca"
      title={plate.name}
      count={`${live.length} carta${live.length === 1 ? '' : 's'}`}
      hue={p.player}
      art={plate.art}
      size="narrow"
      onMinimize={() => setMinimized(true)}
      footer={
        <>
          <span className="sheet__hint">
            a primeira fica mais em cima · {fx.level === 'off' ? 'use as setas' : 'arraste'} para reordenar
            {[...counts].map(([d, n]) => ` · ${n} ${ARRANGE_LABEL[d]}`).join('')}
          </span>
          <button type="button" className="btn-hero" onClick={confirm}>
            Confirmar <kbd>Enter</kbd>
          </button>
        </>
      }
    >
      <Reorder.Group axis="x" values={live} onReorder={setOrder} className="arrange">
        {live.map((id, i) => {
          const c = byId.get(id);
          if (!c) return null;
          const d = destOf(id);
          return (
            <Reorder.Item key={id} value={id} className={`arrange__slot arrange__slot--${d}`} dragListener={fx.level !== 'off'}>
              <span className="arrange__pos">{i + 1}</span>
              <div className="arrange__card">
                <CardBox
                  card={c}
                  def={view.defs[c.oracleId]}
                  art={artOf(c.oracleId, 0, c.printId)}
                  layoutId={`top-${c.cardId}`}
                  onHover={onHover ? () => onHover(c) : undefined}
                />
                {d !== 'top' && <span className="sheet__ribbon">{ARRANGE_LABEL[d]}</span>}
              </div>
              <div className="arrange__order">
                <button type="button" className="btn-ghost" disabled={i === 0} onClick={() => move(id, -1)} title="Mais para cima" aria-label="Mais para cima">
                  <Icon icon={ChevronLeft} size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={i === live.length - 1}
                  onClick={() => move(id, 1)}
                  title="Mais para baixo"
                  aria-label="Mais para baixo"
                >
                  <Icon icon={ChevronRight} size={14} />
                </button>
              </div>
              <div className="arrange__dests" role="radiogroup" aria-label={`Destino de ${c.name}`}>
                {p.destinations.map((x) => (
                  <button
                    key={x}
                    type="button"
                    role="radio"
                    aria-checked={d === x}
                    data-dest={x}
                    className={d === x ? 'is-on' : ''}
                    onClick={() => setDest(new Map(dest).set(id, x))}
                  >
                    {ARRANGE_LABEL[x]}
                  </button>
                ))}
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
    </CardSheet>
  );
}
