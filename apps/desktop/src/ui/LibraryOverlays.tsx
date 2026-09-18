/**
 * Looking through a library (ADR-029), MTGA-style: a full-screen grid of the
 * cards the engine granted to you, the legal ones lit, the rest faded. The
 * engine enumerated the candidates and destinations; this only collects the
 * picks and sends one Choice.
 *
 * Not keyed by decision id on purpose: another seat's manual action re-asks
 * the same session under a new id, and the picks in progress must survive it.
 */
import { useMemo, useState } from 'react';
import { Maximize2, Minus } from 'lucide-react';
import type { ArrangeDestination, Choice, DecisionRequest, ObjectId, ObjectView, PlayerView, SearchDestination } from '@mtg-runner/engine';
import { CardBox } from './CardBox';
import { Icon } from './Icon';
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
  const [dest, setDest] = useState<SearchDestination>(p.destinations.includes('hand') ? 'hand' : p.destinations[0]!);
  const [tapped, setTapped] = useState(false);
  const [picks, setPicks] = useState<Map<ObjectId, Pick>>(new Map());
  const [shuffle, setShuffle] = useState(true);
  const [minimized, setMinimized] = useState(false);

  const cards = useMemo(() => libraryCards(view, p.player, p.cards), [view, p.player, p.cards]);

  if (minimized) {
    return (
      <button type="button" className="libview__restore" onClick={() => setMinimized(false)}>
        <Icon icon={Maximize2} size={14} /> Voltar à busca na biblioteca
      </button>
    );
  }

  const candidates = new Set(p.candidates);
  const q = query.trim().toLowerCase();
  const shown = [...cards]
    .filter((c) => !q || c.name.toLowerCase().includes(q) || [...c.types, ...c.subtypes].some((t) => t.toLowerCase().includes(q)))
    .sort((a, b) => Number(candidates.has(b.objectId)) - Number(candidates.has(a.objectId)) || a.name.localeCompare(b.name));
  const livePicks = [...picks].filter(([id]) => candidates.has(id));

  const toggle = (id: ObjectId) => {
    if (!candidates.has(id)) return;
    const next = new Map(picks);
    if (next.has(id)) next.delete(id);
    else if (livePicks.length < p.max) next.set(id, { to: dest, tapped: dest === 'battlefield' && tapped });
    setPicks(next);
  };

  const confirm = () =>
    decide({
      kind: 'librarySearch',
      picks: livePicks.map(([objectId, x]) => ({ objectId, to: x.to, ...(x.tapped ? { tapped: true } : {}) })),
      shuffle: p.mustShuffle || shuffle,
    });

  const who = view.players[p.player]?.name ?? '';
  return (
    <div className="libview">
      <div className="libview__panel">
        <div className="libview__head">
          <span className="libview__title">
            {p.fromTop ? `Topo da biblioteca de ${who}` : `Biblioteca de ${who}`} <em>({cards.length} cartas)</em>
          </span>
          <div className="libview__headright">
            <input className="libview__search" autoFocus placeholder="Filtrar por nome ou tipo…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button
              type="button"
              className="btn--quiet btn--icon libview__min"
              onClick={() => setMinimized(true)}
              title="Minimizar"
              aria-label="Minimizar"
            >
              <Icon icon={Minus} size={16} />
            </button>
          </div>
        </div>
        <div className="libview__dests">
          <span className="libview__hint">Clique numa carta para mandá-la para</span>
          {p.destinations.map((d) => (
            <button key={d} className={dest === d ? 'btn--picked' : ''} onClick={() => setDest(d)}>
              {SEARCH_LABEL[d]}
            </button>
          ))}
          {dest === 'battlefield' && (
            <label className="libview__check">
              <input type="checkbox" checked={tapped} onChange={(e) => setTapped(e.target.checked)} /> Virada
            </label>
          )}
        </div>
        <div className="libview__grid">
          {shown.map((c) => {
            const pick = picks.get(c.objectId);
            return (
              <div key={c.objectId} className={`libview__cell ${pick ? 'is-picked' : ''}`}>
                <CardBox
                  card={c}
                  def={view.defs[c.oracleId]}
                  art={artOf(c.oracleId, 0, c.printId)}
                  layoutId={`lib-${c.cardId}`}
                  choosable={candidates.has(c.objectId) && !pick}
                  selected={!!pick}
                  dimmed={!candidates.has(c.objectId)}
                  onClick={candidates.has(c.objectId) ? () => toggle(c.objectId) : undefined}
                  onHover={onHover ? () => onHover(c) : undefined}
                />
                {pick && (
                  <span className="libview__tag">
                    → {SEARCH_LABEL[pick.to]}
                    {pick.tapped ? ' (virada)' : ''}
                  </span>
                )}
              </div>
            );
          })}
          {shown.length === 0 && <p className="libview__empty">Nada com esse filtro</p>}
        </div>
        <div className="libview__foot">
          <span>
            {livePicks.length}/{p.max === cards.length ? 'qualquer' : p.max} escolhida(s)
          </span>
          {!p.fromTop && (
            <label className="libview__check">
              <input type="checkbox" checked={p.mustShuffle || shuffle} disabled={p.mustShuffle} onChange={(e) => setShuffle(e.target.checked)} />{' '}
              Embaralhar depois
            </label>
          )}
          <button className="btn--primary" onClick={confirm}>
            {livePicks.length ? 'Confirmar' : 'Não pegar nada'}
          </button>
        </div>
      </div>
    </div>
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
  const [order, setOrder] = useState<ObjectId[]>(p.cards);
  const [dest, setDest] = useState<Map<ObjectId, ArrangeDestination>>(new Map());
  const [minimized, setMinimized] = useState(false);

  if (minimized) {
    return (
      <button type="button" className="libview__restore" onClick={() => setMinimized(false)}>
        <Icon icon={Maximize2} size={14} /> Voltar a organizar o topo
      </button>
    );
  }

  const cards = libraryCards(view, p.player, p.cards);
  const byId = new Map(cards.map((c) => [c.objectId, c]));
  const live = [...order.filter((id) => p.cards.includes(id)), ...p.cards.filter((id) => !order.includes(id))];
  const destOf = (id: ObjectId): ArrangeDestination => dest.get(id) ?? (p.destinations.includes('top') ? 'top' : p.destinations[0]!);

  const move = (id: ObjectId, delta: -1 | 1) => {
    const i = live.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= live.length) return;
    const next = [...live];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setOrder(next);
  };

  const confirm = () => decide({ kind: 'arrangeTop', placements: live.map((objectId) => ({ objectId, to: destOf(objectId) })) });

  return (
    <div className="libview">
      <div className="libview__panel libview__panel--narrow">
        <div className="libview__head">
          <span className="libview__title">
            Topo da biblioteca <em>(o primeiro fica mais em cima)</em>
          </span>
          <button
            type="button"
            className="btn--quiet btn--icon libview__min"
            onClick={() => setMinimized(true)}
            title="Minimizar"
            aria-label="Minimizar"
          >
            <Icon icon={Minus} size={16} />
          </button>
        </div>
        <div className="libview__row">
          {live.map((id, i) => {
            const c = byId.get(id);
            if (!c) return null;
            return (
              <div key={id} className={`libview__slot libview__slot--${destOf(id)}`}>
                <span className="libview__pos">{i + 1}</span>
                <CardBox
                  card={c}
                  def={view.defs[c.oracleId]}
                  art={artOf(c.oracleId, 0, c.printId)}
                  layoutId={`top-${c.cardId}`}
                  onHover={onHover ? () => onHover(c) : undefined}
                />
                <div className="libview__order">
                  <button disabled={i === 0} onClick={() => move(id, -1)} title="Mais para cima">
                    ←
                  </button>
                  <button disabled={i === live.length - 1} onClick={() => move(id, 1)} title="Mais para baixo">
                    →
                  </button>
                </div>
                <div className="libview__destcol">
                  {p.destinations.map((d) => (
                    <button key={d} className={destOf(id) === d ? 'btn--picked' : ''} onClick={() => setDest(new Map(dest).set(id, d))}>
                      {ARRANGE_LABEL[d]}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="libview__foot">
          <span className="libview__hint">Quem vai para o topo ou o fundo fica na ordem mostrada</span>
          <button className="btn--primary" onClick={confirm}>
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}
