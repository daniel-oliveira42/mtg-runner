import { tr } from '../i18n';
/**
 * Looking through a library (ADR-029), MTGA-style: a full-screen sheet of the
 * cards the engine granted to you, quiet until you point at one — the legal
 * ones lift and glow under the pointer, the rest are faded, the picks wear a
 * ribbon and sit in a tray by the confirm button, the card under the pointer
 * big at the side. The engine enumerated the candidates and destinations;
 * this only collects the picks and sends one Choice.
 *
 * Arranging the top is lanes, one per destination (arrangeLanes.ts): every
 * card starts on top, a button under each sends it to another lane, and the
 * cards are dragged (or nudged) into order inside a lane.
 *
 * Not keyed by decision id on purpose: another seat's manual action re-asks
 * the same session under a new id, and the picks in progress must survive it.
 */
import { HorizontalScroll } from './HorizontalScroll';
import { motion, Reorder } from 'motion/react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Maximize2, X } from 'lucide-react';
import type { ArrangeDestination, Choice, DecisionRequest, ObjectId, ObjectView, PlayerView, SearchDestination } from '@mtg-runner/engine';
import { CardBox } from './CardBox';
import { CardSheet, SheetDetail, SheetFilter } from './CardSheet';
import { Icon } from './Icon';
import { matchesQuery, matchesType, typeBuckets, type TypeKey } from './cardFilter';
import { initialLanes, laneOf, moveTo, nudge, ORDERED, placements, reconcile, type Lanes } from './arrangeLanes';
import { usePlateOf } from './frontdoor/seatPlate';
import { useFx } from './frontdoor/useFx';
import { usePromptPrimary } from './promptShortcuts';
import { artOf } from '../game/setup';

const SEARCH_LABEL: Record<SearchDestination, string> = {
  get hand() { return tr("mão"); },
  get battlefield() { return tr("campo"); },
  get graveyard() { return tr("cemitério"); },
  get exile() { return tr("exílio"); },
  get top() { return tr("topo"); },
  get bottom() { return tr("fundo"); },
};

const ARRANGE_LABEL: Record<ArrangeDestination, string> = {
  get top() { return tr("Topo"); },
  get bottom() { return tr("Fundo"); },
  get graveyard() { return tr("Cemitério"); },
  get exile() { return tr("Exílio"); },
  get hand() { return tr("Mão"); },
  get battlefield() { return tr("Campo"); },
};

/** cells that get an entrance; the rest of a 90-card library just appears */
const STAGGERED = 24;

function libraryCards(view: PlayerView, player: number, ids: ObjectId[]): ObjectView[] {
  const byId = new Map((view.zones[player]?.libraryRevealed ?? []).map((r) => [r.card.objectId, r.card]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** the spell or ability doing the looking, when a resolving effect asked (ADR-030) */
function sourceName(view: PlayerView, origin: 'manual' | 'effect' | undefined): string | null {
  return origin === 'effect' ? (view.stack.at(-1)?.name ?? null) : null;
}

/** the minimized sheet's way back, in the topbar's middle — where the table says what it waits on */
function Restore({ label, onClick }: { label: string; onClick: () => void }) {
  const button = (
    <button type="button" data-tutorial="library-restore" className="btn-hero btn-hero--sm sheet__restore" onClick={onClick}>
      <Icon icon={Maximize2} size={14} /> {label}
    </button>
  );
  const slot = document.querySelector('.topbar__center');
  return slot ? createPortal(button, slot) : button;
}

function SourceChip({ name }: { name: string | null }) {
  if (!name) return null;
  return <span className="sheet__source">{tr("por")}{' '}{name}</span>;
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
  const fx = useFx();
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
  // a hand search closes untouched; one a resolving effect asked for must be answered
  const handSearch = p.origin !== 'effect';
  const cancel = () => decide({ kind: 'cancel' });
  usePromptPrimary(minimized ? null : confirm);

  if (minimized) return <Restore label={tr("Voltar à biblioteca")} onClick={() => setMinimized(false)} />;

  const shown = cards
    .filter((c) => matchesQuery(c, query) && matchesType(c, type))
    .sort((a, b) => Number(candidates.has(b.objectId)) - Number(candidates.has(a.objectId)) || a.name.localeCompare(b.name));
  const byId = new Map(cards.map((c) => [c.objectId, c]));

  const toggle = (id: ObjectId) => {
    if (!candidates.has(id)) return;
    const next = new Map(picks);
    if (next.has(id)) next.delete(id);
    else if (livePicks.length < p.max) next.set(id, { to: dest, tapped: dest === 'battlefield' && tapped });
    setPicks(next);
  };
  const unpick = (id: ObjectId) => {
    const next = new Map(picks);
    next.delete(id);
    setPicks(next);
  };

  const plate = plateOf(p.player);
  const anyAmount = p.max === cards.length;
  const full = !anyAmount && livePicks.length >= p.max;
  const dests = new Set(livePicks.map(([, x]) => x.to));
  const primaryLabel = livePicks.length
    ? tr("Pegar {0}{1}", [livePicks.length, dests.size === 1 ? ` → ${SEARCH_LABEL[[...dests][0]!]}` : ''])
    : tr("Não pegar nada");
  const legalCount = cards.filter((c) => candidates.has(c.objectId)).length;
  return (
    <CardSheet
      eyebrow={tr("Biblioteca · {0}", [plate.name])}
      title={p.fromTop ? tr("Olhar o topo") : tr("Buscar no grimório")}
      count={tr("{0} cartas", [legalCount === cards.length ? cards.length : tr("{0} de {1}", [legalCount, cards.length])])}
      hue={p.player}
      art={plate.art}
      hero="compact"
      tools={<SourceChip name={sourceName(view, p.origin)} />}
      onMinimize={() => setMinimized(true)}
      onClose={handSearch ? cancel : undefined}
      footer={
        <>
          <HorizontalScroll label={tr("Cartas escolhidas")} className="horizontal-scroll--tray">
            <div className="sheet__tray">
              <span className="sheet__tally">
                {anyAmount ? `${livePicks.length} escolhida${livePicks.length === 1 ? '' : 's'}` : tr("{0} de {1}", [livePicks.length, p.max])}
              </span>
              {livePicks.length === 0 ? (
                <span className="sheet__hint">{p.max === 1 ? tr("clique numa carta para pegar") : tr("clique para pegar {0}", [anyAmount ? 'quantas quiser' : tr("até {0}", [p.max])])}</span>
              ) : (
                livePicks.map(([id, x]) => {
                  const c = byId.get(id);
                  const art = c ? artOf(c.oracleId, c.faceIndex, c.printId) : undefined;
                  return (
                    <button
                      key={id}
                      type="button"
                      className="sheet__pick"
                      title={tr("{0} → {1} — clique para devolver", [c?.name ?? '', SEARCH_LABEL[x.to]])}
                      onClick={() => unpick(id)}
                      onMouseEnter={() => c && setFocus(c)}
                    >
                      <span className="sheet__pick-art" style={art ? { backgroundImage: `url("${art}")` } : undefined} />
                      <span className="sheet__pick-to">{SEARCH_LABEL[x.to]}</span>
                      <Icon icon={X} size={11} />
                    </button>
                  );
                })
              )}
            </div>
          </HorizontalScroll>
          {!p.fromTop && (
            <label className="sheet__check">
              <input type="checkbox" checked={p.mustShuffle || shuffle} disabled={p.mustShuffle} onChange={(e) => setShuffle(e.target.checked)} />
              {tr('Embaralhar depois')}
            </label>
          )}
          {handSearch && <button type="button" className="btn-ghost" onClick={cancel}>{tr("Cancelar")}</button>}
          <button type="button" className="btn-hero" onClick={confirm}>
            {primaryLabel} <kbd>Enter</kbd>
          </button>
        </>
      }
    >
      <div className="sheet__main">
        <div className="sheet__pane">
          <div className="sheet__toolbar">
            <SheetFilter query={query} onQuery={setQuery} buckets={typeBuckets(cards)} type={type} onType={setType} autoFocus onEnter={confirm} />
            <div className="sheet__dests">
              <span className="sheet__hint">{tr("mandar para")}</span>
              <div className="sheet__seg" role="radiogroup" aria-label={tr("Destino")}>
                {p.destinations.map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={dest === d} className={dest === d ? 'is-on' : ''} onClick={() => setDest(d)}>
                    {SEARCH_LABEL[d]}
                  </button>
                ))}
              </div>
              {dest === 'battlefield' && (
                <label className="sheet__check">
                  <input type="checkbox" checked={tapped} onChange={(e) => setTapped(e.target.checked)} />{tr("Virada")}</label>
              )}
            </div>
          </div>
          <div className={`sheet__grid${full ? ' is-full' : ''}`}>
            {shown.map((c, i) => {
              const pick = picks.get(c.objectId);
              const legal = candidates.has(c.objectId);
              return (
                <motion.div
                  key={c.objectId}
                  className={['sheet__cell', pick ? 'is-picked' : '', legal ? 'is-legal' : 'is-out'].filter(Boolean).join(' ')}
                  onMouseEnter={() => setFocus(c)}
                  initial={fx.level === 'off' || i >= STAGGERED ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: fx.dur(0.24), delay: fx.dur(Math.min(i, STAGGERED) * 0.015) }}
                >
                  <CardBox
                    card={c}
                    def={view.defs[c.oracleId]}
                    art={artOf(c.oracleId, 0, c.printId)}
                    layoutId={`lib-${c.cardId}`}
                    lazy
                    dimmed={!legal}
                    onClick={legal ? () => toggle(c.objectId) : undefined}
                    onHover={onHover ? () => onHover(c) : undefined}
                  />
                  {pick && (
                    <span className="sheet__ribbon">
                      {SEARCH_LABEL[pick.to]}
                      {pick.tapped ? tr(" · virada") : ''}
                    </span>
                  )}
                </motion.div>
              );
            })}
            {shown.length === 0 && <p className="sheet__empty">{tr("Nada com esse filtro")}</p>}
          </div>
        </div>
        <SheetDetail card={focus ?? shown.find((c) => candidates.has(c.objectId)) ?? shown[0] ?? null} view={view} />
      </div>
    </CardSheet>
  );
}

function arrangeTitle(destinations: readonly ArrangeDestination[]): string {
  const set = [...destinations].sort().join(',');
  if (set === 'bottom,top') return tr("Vidência");
  if (set === 'graveyard,top') return tr("Vigiar");
  return tr("Olhar o topo");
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
  const [arranged, setLanes] = useState<Lanes>(() => initialLanes(p.cards, p.destinations));
  const [minimized, setMinimized] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [tapped, setTapped] = useState<Set<ObjectId>>(new Set());
  const [focus, setFocus] = useState<ObjectId | null>(null);
  const plateOf = usePlateOf(view);
  const manual = p.origin === 'manual' && !!p.manualLook;
  const whole = p.manualLook === 'all';

  const lanes = reconcile(arranged, p.cards, p.destinations);
  const confirm = () => decide({
    kind: 'arrangeTop',
    placements: placements(lanes, p.destinations).map((x) => manual && x.to === 'battlefield' ? { ...x, tapped: tapped.has(x.objectId) } : x),
    ...(manual ? { shuffle } : {}),
  });
  const cancel = () => decide({ kind: 'cancel' });
  usePromptPrimary(minimized ? null : confirm);

  if (minimized) return <Restore label={whole ? tr("Voltar ao grimório") : tr("Voltar ao topo da biblioteca")} onClick={() => setMinimized(false)} />;

  const cards = libraryCards(view, p.player, p.cards);
  const byId = new Map(cards.map((c) => [c.objectId, c]));
  const plate = plateOf(p.player);
  const still = fx.level === 'off';
  const originalPositions = new Map((view.zones[p.player]?.libraryRevealed ?? []).map((x) => [x.card.objectId, x.index + 1]));
  const hover = (c: ObjectView) => {
    setFocus(c.objectId);
    onHover?.(c);
  };

  const card = (id: ObjectId, lane: ArrangeDestination, i: number, n: number) => {
    const c = byId.get(id);
    if (!c) return null;
    const ordered = ORDERED.includes(lane);
    return (
      <>
        {ordered && <span className="arrange__pos" title={tr("{0}ª carta nesta fila", [i + 1])}>{i + 1}</span>}
        <div className="arrange__card">
          <CardBox card={c} def={view.defs[c.oracleId]} art={artOf(c.oracleId, c.faceIndex, c.printId)} layoutId={`top-${c.cardId}`} onHover={() => hover(c)} />
          {ordered && n > 1 && (
            <>
              <button
                type="button"
                className="arrange__nudge arrange__nudge--prev"
                disabled={i === 0}
                onClick={() => setLanes(nudge(lanes, id, -1))}
                title={tr("Mais para cima")}
                aria-label={tr("{0} mais para cima", [c.name])}
              >
                <Icon icon={manual ? ChevronUp : ChevronLeft} size={14} />
              </button>
              <button
                type="button"
                className="arrange__nudge arrange__nudge--next"
                disabled={i === n - 1}
                onClick={() => setLanes(nudge(lanes, id, 1))}
                title={tr("Mais para baixo")}
                aria-label={tr("{0} mais para baixo", [c.name])}
              >
                <Icon icon={manual ? ChevronDown : ChevronRight} size={14} />
              </button>
            </>
          )}
        </div>
        {manual && <div className="arrange__info">
          <strong>{c.name}</strong>
          <span>{tr("Posição atual:")}{' '}{originalPositions.get(id)}{tr("ª do topo")}{originalPositions.get(id) === 1 ? tr(" · Topo") : originalPositions.get(id) === view.zones[p.player]?.librarySize ? tr(" · Fundo") : ''}</span>
          {ordered && <span>{lane === 'top' && i === 0 ? tr("Próxima compra") : lane === 'bottom' && i === n - 1 ? tr("Fundo do grimório") : tr("{0}ª na fila {1}", [i + 1, ARRANGE_LABEL[lane].toLowerCase()])}</span>}
        </div>}
        <div className="arrange__acts" onPointerDown={(e) => e.stopPropagation()}>
          {p.destinations
            .filter((d) => d !== laneOf(lanes, id))
            .map((d) => (
              <button key={d} type="button" className="arrange__send" data-dest={d} onClick={() => setLanes(moveTo(lanes, id, d))} title={tr("Mandar {0} para {1}", [c.name, ARRANGE_LABEL[d].toLowerCase()])}>
                {ARRANGE_LABEL[d]}
              </button>
            ))}
          {manual && lane === 'battlefield' && <label className="arrange__tapped">
            <input type="checkbox" checked={tapped.has(id)} onChange={(e) => {
              const next = new Set(tapped);
              if (e.target.checked) next.add(id); else next.delete(id);
              setTapped(next);
            }} />{tr("Entrar virada")}</label>}
        </div>
      </>
    );
  };

  return (
    <CardSheet
      className={manual ? 'library-arrange' : undefined}
      eyebrow={`${whole ? tr("Grimório") : tr("Topo da biblioteca")} · ${plate.name}${manual ? tr(" · só você vê") : ''}`}
      title={whole ? tr("Ver grimório inteiro") : arrangeTitle(p.destinations)}
      count={tr("{0} carta{1}", [p.cards.length, p.cards.length === 1 ? '' : 's'])}
      hue={p.player}
      art={plate.art}
      size={manual ? 'wide' : 'narrow'}
      hero="compact"
      tools={<SourceChip name={sourceName(view, p.origin)} />}
      onMinimize={() => setMinimized(true)}
      onClose={manual ? cancel : undefined}
      footer={
        <>
          <span className="sheet__hint">
            {tr('A primeira carta de cada fila fica por cima. {0} para reordenar.', [still ? tr('Use as setas') : tr('Arraste')])}</span>
          {manual && <>
            <label className="sheet__shuffle"><input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />{' '}{tr("Embaralhar ao confirmar")}</label>
            <button type="button" className="btn-ghost" onClick={cancel}>{tr("Cancelar")}</button>
          </>}
          <button type="button" className="btn-hero" onClick={confirm}>{tr("Confirmar")}<kbd>Enter</kbd>
          </button>
        </>
      }
    >
      <div className={manual ? 'sheet__main' : 'sheet__body'}>
      <motion.div className="lanes" layoutScroll>
        {p.destinations.map((d) => {
          const ids = lanes[d] ?? [];
          return (
            <section key={d} className={`lane lane--${d}${ids.length === 0 ? ' is-empty' : ''}`} data-dest={d}>
              <header className="lane__head">
                <span className="lane__name">{ARRANGE_LABEL[d]}</span>
                <span className="lane__count">{ids.length}</span>
                {d === 'top' && ids.length > 0 && <span className="lane__hint">{tr("Topo → fundo · a primeira é a próxima compra")}</span>}
                {d === 'bottom' && ids.length > 1 && <span className="lane__hint">{tr("a última vai para o fundo de tudo")}</span>}
              </header>
              {ids.length === 0 ? (
                <p className="lane__empty">{tr("nenhuma carta aqui")}</p>
              ) : ORDERED.includes(d) ? (
                <HorizontalScroll label={ARRANGE_LABEL[d]} className={manual ? "horizontal-scroll--vertical" : undefined}>
                  <Reorder.Group layoutScroll axis={manual ? 'y' : 'x'} values={ids} onReorder={(next: ObjectId[]) => setLanes({ ...lanes, [d]: next })} className="lane__cards">
                    {ids.map((id, i) => (
                      <Reorder.Item key={id} value={id} className="arrange__slot" dragListener={!still} onMouseEnter={() => { const c = byId.get(id); if (c) hover(c); }} onFocus={() => { const c = byId.get(id); if (c) hover(c); }}>
                        {card(id, d, i, ids.length)}
                      </Reorder.Item>
                    ))}
                  </Reorder.Group>
                </HorizontalScroll>
              ) : (
                <HorizontalScroll label={ARRANGE_LABEL[d]} className={manual ? "horizontal-scroll--vertical" : undefined}>
                  <div className="lane__cards">
                    {ids.map((id, i) => (
                      <div key={id} className="arrange__slot" onMouseEnter={() => { const c = byId.get(id); if (c) hover(c); }} onFocus={() => { const c = byId.get(id); if (c) hover(c); }}>
                        {card(id, d, i, ids.length)}
                      </div>
                    ))}
                  </div>
                </HorizontalScroll>
              )}
            </section>
          );
        })}
      </motion.div>
      {manual && <SheetDetail card={byId.get(focus ?? -1) ?? cards[0] ?? null} view={view} />}
      </div>
    </CardSheet>
  );
}
