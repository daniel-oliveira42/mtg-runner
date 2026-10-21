import { tr } from '../i18n';
import { attachmentWouldCycle } from '@mtg-runner/engine';
/**
 * Right click on a card: every EDHPlay-style gesture on that one card, each a
 * `manual.*` action through the engine (ADR-004/027) — never a free client
 * move. The sidebar inspector also offers a direct detach button; the
 * table-wide kit is the ⚡ modal (ManualPanel.tsx).
 *
 * The menu holds an ObjectId, not the ObjectView it was opened on, and reads
 * the card from the live view on every render: bumping a counter twice must
 * send 1 then 2, not 1 twice. A card that changes zone is a new object
 * (CR 400.7), so once the id is gone from the view the menu closes itself.
 *
 * One-shot gestures (move, tap, copy…) close the menu; counter steppers keep it
 * open, since they are clicked in runs. Any press outside it, Escape or the ✕
 * closes it. Submenus are `position: fixed` against
 * their row, so the menu itself can scroll on a short window without clipping
 * them.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { expandAssist, handlerOf, MANA_TYPES, type Action, type ManualZone, type ObjectId, type Zone, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { choosingTargets } from './CardActions';
import { useDismiss } from './useDismiss';
import { COUNTER_LABEL, fixedProducePips, pipClass, pipGlyph } from './format';
import { apartTwins, pileOf } from './boardLayout';
import { joinPile, splitPile, usePileApart } from './pileApart';
import { cardKeyLabel, keymapOf, type CardKey } from './tableKeymap';
import { useKeyPrefs } from '../game/keyPrefs';
import { EditableNumber } from './EditableNumber';
import { usePtPreview } from './ptPreview';
import { CounterPicker } from './CounterPicker';
import { StackNoteForm } from './StackNoteForm';
import { describeModifier, KEYWORD_LABEL } from './statusItems';
import { statusIcon } from './CardStatus';
import { Icon } from './Icon';
import { handlesCard } from './ownSide';
import { backFaceName, canReveal, cardName } from './cardFaces';

export interface CardMenuAt {
  objectId: ObjectId;
  x: number;
  y: number;
}

/** Room kept between a menu and the window edge. */
export const MARGIN = 8;

/** The card behind an open menu, looked up in the live view wherever it can be seen. */
export function menuCard(view: PlayerView, objectId: ObjectId): ObjectView | undefined {
  const visible = (c: ObjectView | { hidden: true }): c is ObjectView => !('hidden' in c);
  return [
    ...view.battlefield,
    ...view.zones.flatMap((z) => [...z.hand.filter(visible), ...z.graveyard, ...z.exile.filter(visible), ...z.command]),
    ...view.stack.flatMap((s) => (s.spell ? [s.spell] : [])),
  ].find((c) => c.objectId === objectId);
}

export function canOpenCardMenu(view: PlayerView, seat: Seat, card: ObjectView): boolean {
  // in the scripted game a spell on the stack is the engine's to move (manual.counter lives
  // on the stack item); at the hand-played table the stack is one more place to move cards
  return !!view.players[seat]?.manualAllowed && (card.zone !== 'stack' || view.play === 'table');
}

/** The hand-played table only: put a card on the stack by hand — nothing resolves it. */
export const STACK_MOVE: { label: string; to: Zone; position?: 'top' | 'bottom'; faceDown?: boolean } = { get label() { return tr("Pilha"); }, to: 'stack' };

/** The hand-played table only: morph, manifest, disguise, cloak — a nameless 2/2 only you look at. */
export const FACE_DOWN_MOVE: { label: string; to: ManualZone; position?: 'top' | 'bottom'; faceDown?: boolean } = { get label() { return tr("Campo, virada para baixo"); }, to: 'battlefield', faceDown: true };

/** The moves a menu offers: the table adds the face-down battlefield and the stack. */
export function menuMoves(tableMode: boolean): { label: string; to: Zone; position?: 'top' | 'bottom'; faceDown?: boolean }[] {
  return tableMode ? [MOVES[0]!, FACE_DOWN_MOVE, ...MOVES.slice(1), STACK_MOVE] : MOVES;
}

export const MOVES: { label: string; to: ManualZone; position?: 'top' | 'bottom'; faceDown?: boolean }[] = [
  { get label() { return tr("Campo"); }, to: 'battlefield' },
  { get label() { return tr("Mão"); }, to: 'hand' },
  { get label() { return tr("Cemitério"); }, to: 'graveyard' },
  { get label() { return tr("Exílio"); }, to: 'exile' },
  { get label() { return tr("Exílio, virada para baixo"); }, to: 'exile', faceDown: true },
  { get label() { return tr("Zona de comando"); }, to: 'command' },
  { get label() { return tr("Topo do grimório"); }, to: 'library', position: 'top' },
  { get label() { return tr("Fundo do grimório"); }, to: 'library', position: 'bottom' },
];

/** Zone name and its possessive when the zone is yours ("sua mão", "seu cemitério"). */
const ZONE_LABEL: Record<string, [string, string]> = {
  get battlefield(): [string, string] { return [tr("campo"), tr("seu campo")]; },
  get hand(): [string, string] { return [tr("mão"), tr("sua mão")]; },
  get graveyard(): [string, string] { return [tr("cemitério"), tr("seu cemitério")]; },
  get exile(): [string, string] { return [tr("exílio"), tr("seu exílio")]; },
  get command(): [string, string] { return [tr("zona de comando"), tr("sua zona de comando")]; },
};

function whereLabel(view: PlayerView, you: Seat, card: ObjectView): string {
  // on the battlefield it is the controller's side that matters, anywhere else the owner's zone
  const seat = card.zone === 'battlefield' ? card.controller : card.owner;
  const [zone, yours] = ZONE_LABEL[card.zone] ?? [card.zone, card.zone];
  return seat === you ? yours : tr("{0} de {1}", [zone, view.players[seat]?.name ?? tr("assento {0}", [seat])]);
}

/** The hand-played table's key for a move (tableKeymap.ts): none for the moves it has no key for. */
export function moveKey(m: { to: Zone; position?: 'top' | 'bottom'; faceDown?: boolean }): CardKey | undefined {
  if (m.faceDown) return undefined;
  if (m.to === 'library') return m.position === 'bottom' ? 'libraryBottom' : 'libraryTop';
  return ({ hand: 'hand', graveyard: 'graveyard', exile: 'exile', stack: 'stack' } as const)[m.to as 'hand'];
}

/** A key written beside a menu row; the scripted game has no card keys, so it passes none. */
export function MenuKey({ k }: { k: string | undefined }) {
  return k ? <kbd className="card-menu__key">{k}</kbd> : null;
}

type Sub = { key: string; anchor: DOMRect };
type ItemOpts = { hint?: string; className?: string; title?: string; inSub?: boolean; kbd?: CardKey };

export function CardMenu({
  at,
  view,
  table,
  onClose,
  batchSelect,
  onToggleBatch,
  onCreateToken,
  counterSuggestions = [],
}: {
  at: CardMenuAt;
  view: PlayerView;
  table: Table;
  onClose: () => void;
  /** the shared multi-select (BatchMenu.tsx) — this card's own checkbox lives in the header */
  batchSelect?: Set<ObjectId>;
  onToggleBatch?: (objectId: ObjectId) => void;
  /** "Criar ficha…": the token window, with this card's tokens and controller first */
  onCreateToken?: (objectId: ObjectId) => void;
  /** "Outro marcador…" chips: the common kinds and your deck's (deckTokens.ts) */
  counterSuggestions?: readonly string[];
}) {
  const card = menuCard(view, at.objectId);
  const ptPreview = usePtPreview(at.objectId);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [sub, setSub] = useState<Sub | null>(null);
  // "Exílio virada, por outro…" swaps itself for one row per player
  const [pickExiler, setPickExiler] = useState(false);
  const subCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const apart = usePileApart();

  useEffect(() => {
    if (!card) onClose();
  }, [card, onClose]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(MARGIN, Math.min(at.x, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(at.y, window.innerHeight - height - MARGIN)),
    });
    // measured once, where it opened: a row appearing later must not make it jump
  }, [at.x, at.y]);

  useDismiss(onClose);

  useEffect(() => () => { if (subCloseTimer.current) clearTimeout(subCloseTimer.current); }, []);

  useEffect(() => {
    // pointerdown in capture: the table's gestures preventDefault their pointerdown,
    // which suppresses mousedown — a click on the empty board would never close this
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const keymap = keymapOf(useKeyPrefs());
  if (!card) return null;

  const you = table.youSeat;
  const id = card.objectId;
  // another seat's card: only what you make of it with your own (a copy, a token) — attach and control go from your card
  const mine = handlesCard(view, you, card);
  const locked = choosingTargets(table);
  const onBf = card.zone === 'battlefield';
  const def = view.defs[card.oracleId];
  const assists = def?.faces[card.faceIndex]?.script?.assists ?? [];
  const alive = view.players.filter((p) => !p.lost);
  const hosts = onBf ? view.battlefield.filter((o) => !attachmentWouldCycle(id, o.objectId, (id) => view.battlefield.find((c) => c.objectId === id))) : [];
  const stuck = card.modifiers.filter((m) => m.flags?.includes('doesntUntap'));
  const creature = card.types.includes('Creature');
  // the identical copies drawn as one pile with this card, and the ones "Separar" split from it
  const face = def?.faces[card.faceIndex] ?? def?.faces[0];
  // a noncreature nobody annotated yet has no P/T in the view: start from the printed one, else 0
  const shownPower = ptPreview?.power ?? card.power ?? face?.power ?? 0;
  const shownToughness = ptPreview?.toughness ?? card.toughness ?? face?.toughness ?? 0;
  const pile = onBf ? pileOf(view, id, apart) : [];
  const twins = onBf && pile.length === 1 ? apartTwins(view, id, apart) : [];

  // Show existing counters in every visible zone; +1/+1 and −1/−1 on any permanent, loyalty on planeswalkers.
  const counterKinds = [
    ...new Set([
      ...(onBf ? ['+1/+1', '-1/-1'] : []),
      ...(onBf && card.types.includes('Planeswalker') ? ['loyalty'] : []),
      ...Object.entries(card.counters).filter(([, n]) => n > 0).map(([k]) => k),
    ]),
  ];

  const once = (...actions: Action[]) => {
    for (const a of actions) table.act(a);
    onClose();
  };
  // the hand-played table sends the step itself: two seats clicking + at once both count
  const stepCounter = (counter: string, now: number, delta: number) =>
    view.play === 'table'
      ? table.act({ type: 'manual.adjustCounters', seat: you, objectId: id, counter, delta })
      : table.act({ type: 'manual.setCounters', seat: you, objectId: id, counter, count: Math.max(0, now + delta) });

  const setCounter = (counter: string, count: number) =>
    table.act({ type: 'manual.setCounters', seat: you, objectId: id, counter, count });

  const cancelSubClose = () => {
    if (subCloseTimer.current) clearTimeout(subCloseTimer.current);
    subCloseTimer.current = null;
  };
  const closeSubSoon = () => {
    cancelSubClose();
    subCloseTimer.current = setTimeout(() => setSub(null), 500);
  };
  const openSub = (key: string, e: ReactMouseEvent<HTMLElement>) => {
    cancelSubClose();
    setSub({ key, anchor: e.currentTarget.getBoundingClientRect() });
  };

  const src = view.players[you]?.manaSources.find((s) => s.objectId === id);
  const tableMode = view.play === 'table';
  const keyOf = (k: CardKey | undefined) => (tableMode && k ? cardKeyLabel(k, keymap) : undefined);
  const produceItem = () => {
    // the hand-played table has no payment pool: tapping a basic land counts its mana instead
    if (tableMode || !onBf || !src || src.debt) return null;
    const fixed = fixedProducePips(src);
    if (fixed) {
      return item('produce', tr("Produzir mana"), () =>
        once({ type: 'manual.produceMana', seat: you, objectId: id, pips: fixed as (typeof MANA_TYPES)[number][] }),
      );
    }
    if (src.mana.length === 1) {
      return submenu(
        'produce',
        tr("Produzir mana"),
        src.mana[0]!.map((pip) =>
          item(
            `produce-${pip}`,
            <span className="card-menu__pip">
              <b className={pipClass(pip)}>{pipGlyph(pip)}</b> {pip}
            </span>,
            () => once({ type: 'manual.produceMana', seat: you, objectId: id, pips: [pip] }),
            { inSub: true },
          ),
        ),
      );
    }
    return null;
  };

  // a row of the menu itself closes any open submenu on hover; a row inside a submenu must not
  const item = (key: string, label: ReactNode, onClick: () => void, opts: ItemOpts = {}) => (
    <button
      key={key}
      data-tutorial={`card-${key}`}
      type="button"
      role="menuitem"
      className={['card-menu__item', opts.className].filter(Boolean).join(' ')}
      title={opts.title}
      onMouseEnter={opts.inSub ? undefined : closeSubSoon}
      onClick={onClick}
    >
      <span>{label}</span>
      {opts.hint && <em className="card-menu__hint">{opts.hint}</em>}
      <MenuKey k={keyOf(opts.kbd)} />
    </button>
  );

  const submenu = (key: string, label: string, children: ReactNode, kbd?: CardKey) => (
    <div className="card-menu__subwrap" key={key}>
      <button
        type="button"
        role="menuitem"
        data-tutorial={`card-${key}`}
        aria-haspopup="menu"
        aria-expanded={sub?.key === key}
        className={`card-menu__item card-menu__item--sub ${sub?.key === key ? 'is-open' : ''}`}
        onMouseEnter={(e) => openSub(key, e)}
        onClick={(e) => openSub(key, e)}
      >
        <span>{label}</span>
        <MenuKey k={keyOf(kbd)} />
        <em className="card-menu__chevron">▸</em>
      </button>
      {sub?.key === key && !locked && <Flyout anchor={sub.anchor} onMouseEnter={cancelSubClose}>{children}</Flyout>}
    </div>
  );

  const others = alive.filter((p) => p.seat !== you);
  const backFace = onBf ? null : backFaceName(def);
  // an effect of another seat exiled it face down: that seat may look at it (the owner always does)
  const exilers = tableMode ? others.filter((p) => p.seat !== card.owner) : [];
  const exileFaceDown = (exiledBy: Seat) =>
    once({ type: 'manual.moveCard', seat: you, objectId: id, to: 'exile', faceDown: true, exiledBy });
  const exileByItems = () => {
    if (exilers.length === 0) return [];
    if (!pickExiler) {
      return [item('move-exile-by', tr("Exílio, virada, por outro…"), () => setPickExiler(true), {
        inSub: true,
        get title() { return tr("um efeito de outro jogador exilou a carta: quem exilou também vê"); },
      })];
    }
    return exilers.map((p) =>
      item(`move-exile-by-${p.seat}`, tr("Exílio, virada, por {0}", [p.name]), () => exileFaceDown(p.seat), {
        inSub: true,
        get title() { return tr("{0} também vê a carta no exílio", [p.name]); },
      }),
    );
  };

  return (
    <div
      ref={ref}
      role="menu"
      className={`card-menu ${locked ? 'card-menu--locked' : ''}`}
      style={pos ?? { left: at.x, top: at.y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="card-menu__head">
        <span className="card-menu__head-row">
          <span className="card-menu__name">{cardName(card)}</span>
          {onToggleBatch && mine && (
            <button
              type="button"
              data-tutorial="card-select" className={`card-menu__batch-toggle ${batchSelect?.has(id) ? 'is-on' : ''}`}
              title={tr("ctrl/cmd-clique na carta faz o mesmo — junte várias para agir em lote (BatchMenu)")}
              onClick={() => onToggleBatch(id)}
            >
              {batchSelect?.has(id) ? tr("✓ selecionada") : tr("+ selecionar")}
            </button>
          )}
          <button type="button" data-tutorial="card-close" className="card-menu__close" aria-label={tr("Fechar")} title={tr("Fechar (Esc)")} onClick={onClose}>
            ✕
          </button>
        </span>
        <span className="card-menu__where">
          {whereLabel(view, you, card)}
          {card.faceDown ? tr(" · virada para baixo") : ''}
          {card.exiledBy !== undefined ? tr(" · exilada por {0}", [card.exiledBy === you ? tr("você") : view.players[card.exiledBy]?.name ?? '']) : ''}
          {card.isToken ? tr(" · ficha") : ''}
        </span>
      </div>
      {locked && <em className="card-menu__warn">{tr("Indisponível enquanto você escolhe alvos")}</em>}

      <fieldset className="card-menu__body" disabled={locked}>
        {!mine && <em className="card-menu__warn">{tr("Só {0} mexe nesta carta", [view.players[handlerOf(card)]?.name ?? ''])}</em>}

        {mine && assists.length > 0 && (
          <div className="card-menu__group">
            <span className="card-menu__label">{tr("Atalhos da carta")}</span>
            {assists.map((a) =>
              item(a.label, a.label, () => once(...expandAssist(view, you, id, a)), { className: 'card-menu__item--assist' }),
            )}
          </div>
        )}

        {mine && onBf && (
          <div className="card-menu__group">
            {item('tap', card.tapped ? tr("Desvirar") : tr("Virar"), () =>
              once({ type: 'manual.tap', seat: you, objectId: id, tapped: !card.tapped }),
              { kbd: 'tap' },
            )}
            {pile.length > 1 &&
              item('tap-pile', tr(card.tapped ? "Desvirar todas ({0})" : "Virar todas ({0})", [pile.length]), () =>
                once(...pile.map((c): Action => ({ type: 'manual.tap', seat: you, objectId: c.objectId, tapped: !card.tapped }))),
              )}
            {pile.length > 1 &&
              item('split-pile', tr("Separar ({0})", [pile.length]), () => {
                splitPile(pile.map((c) => c.objectId));
                onClose();
              }, { get title() { return tr("desfaz a pilha e mostra cada cópia sozinha, só na sua tela"); } })}
            {twins.length > 0 &&
              item('join-pile', tr("Juntar ({0})", [twins.length]), () => {
                joinPile(twins.map((c) => c.objectId));
                onClose();
              }, { get title() { return tr("empilha de novo as cópias iguais, só na sua tela"); } })}
            {produceItem()}
          </div>
        )}

        {mine && <div className="card-menu__group">
          <span className="card-menu__label">{tr("Marcadores")}<MenuKey k={keyOf('counters')} /></span>
          {counterKinds.map((k) => {
            const n = card.counters[k] ?? 0;
            // an ability counter is on or off: no quantity to step
            if (KEYWORD_LABEL[k]) return (
              <div key={k} className="card-menu__stepper">
                <span><Icon icon={statusIcon(k)} size={14} />{KEYWORD_LABEL[k]}</span>
                <button type="button" aria-label={tr("tirar {0}", [KEYWORD_LABEL[k]])} onClick={() => setCounter(k, 0)}>×</button>
              </div>
            );
            return (
              <div key={k} className="card-menu__stepper">
                <span>{COUNTER_LABEL[k] ?? k}</span>
                <button type="button" aria-label={tr("tirar {0}", [k])} disabled={n === 0} onClick={() => stepCounter(k, n, -1)}>
                  −
                </button>
                <EditableNumber value={n} min={0} label={tr("quantidade de {0}", [k])} onCommit={(count) => setCounter(k, count)} />
                <button type="button" data-tutorial={k === '+1/+1' ? 'card-counter' : undefined} aria-label={tr("pôr {0}", [k])} onClick={() => stepCounter(k, n, 1)}>
                  +
                </button>
              </div>
            );
          })}
          {submenu('new-counter', tr("Outro marcador…"),
            <CounterPicker has={(k) => (card.counters[k] ?? 0) > 0} suggestions={counterSuggestions} shown={counterKinds}
              onKeyword={(k) => setCounter(k, (card.counters[k] ?? 0) > 0 ? 0 : 1)}
              onAdd={(counter, delta) => table.act({ type: 'manual.adjustCounters', seat: you, objectId: id, counter, delta })} />)}
        </div>}

        {mine && onBf && (
          <div className="card-menu__group">
            <div className="card-menu__pt">
              <span>{tr("P/T")}</span>
              <EditableNumber value={shownPower} label={tr("poder")}
                onCommit={(power) => table.setPowerToughness(id, { power, toughness: shownToughness }, 'power')} />
              <span>/</span>
              <EditableNumber value={shownToughness} label={tr("resistência")}
                onCommit={(toughness) => table.setPowerToughness(id, { power: shownPower, toughness }, 'toughness')} />
            </div>
            {card.modifiers.map((m) => (
              <div key={m.id} className="card-menu__stepper card-menu__modifier" data-modifier={m.id}>
                <span>{describeModifier(m)}</span>
                <button type="button" aria-label={tr("tirar {0}", [describeModifier(m)])}
                  onClick={() => table.act({ type: 'manual.removeModifier', seat: you, objectId: id, modifierId: m.id })}>×</button>
              </div>
            ))}
          </div>
        )}

        {canReveal(card, you) && (
          <div className="card-menu__group">
            {submenu('reveal', tr("Revelar a"), <>
              {item('reveal-all', tr("Todos"), () =>
                once({ type: 'manual.reveal', seat: you, objectIds: [id], to: 'all', until: 'endOfTurn' }),
                { inSub: true, get title() { return tr("mostra esta carta para a mesa até o fim do turno"); }, kbd: 'reveal' },
              )}
              {others.map((p) =>
                item(`reveal-${p.seat}`, p.name, () =>
                  once({ type: 'manual.reveal', seat: you, objectIds: [id], to: [p.seat], until: 'endOfTurn' }),
                  { inSub: true, get title() { return tr("só {0} vê esta carta, até o fim do turno ou até ela mudar de zona", [p.name]); } },
                ),
              )}
            </>, 'reveal')}
            {card.zone === 'hand' &&
              submenu('reveal-hand', tr("Revelar a mão a"), <>
                {item('reveal-hand-all', tr("Todos"), () => once({ type: 'manual.revealHand', seat: you, to: 'all' }), {
                  inSub: true,
                  get title() { return tr("mostra todas as cartas da sua mão para a mesa até o fim do turno"); },
                })}
                {others.map((p) =>
                  item(`reveal-hand-${p.seat}`, p.name, () => once({ type: 'manual.revealHand', seat: you, to: [p.seat] }), {
                    inSub: true,
                    get title() { return tr("só {0} vê a sua mão, até o fim do turno", [p.name]); },
                  }),
                )}
              </>)}
          </div>
        )}

        <div className="card-menu__group">
          {mine && submenu(
            'move',
            tr("Mover para"),
            menuMoves(tableMode).filter((m) => m.to !== card.zone).flatMap((m) => [
              item(
                `move-${m.to}${m.faceDown ? '-facedown' : ''}${m.position ? `-${m.position}` : ''}`,
                m.label,
                () =>
                  once({
                    type: 'manual.moveCard',
                    seat: you,
                    objectId: id,
                    to: m.to,
                    ...(m.position ? { position: m.position } : {}),
                    ...(m.faceDown ? { faceDown: true } : {}),
                  }),
                { inSub: true, kbd: moveKey(m) },
              ),
              ...(m.to === 'battlefield' && !m.faceDown && backFace
                ? [item('move-battlefield-back', tr("Campo com a outra face"), () =>
                    once({ type: 'manual.moveCard', seat: you, objectId: id, to: 'battlefield', faceIndex: 1 }),
                    { inSub: true, hint: backFace, get title() { return tr("entra já transformada, ou pela face de trás de uma carta modal"); } },
                  )]
                : []),
              ...(m.to === 'exile' && m.faceDown ? exileByItems() : []),
            ]),
          )}

          {card.zone !== 'hand' && !(onBf && card.faceDown) &&
            (creature
              ? submenu(
                  'copy',
                  tr("Criar cópia"),
                  <>
                    {item('copy', tr("Ficha cópia"), () => once({ type: 'manual.copyToken', seat: you, objectId: id }), { inSub: true, kbd: 'copy' })}
                    {item(
                      'insect',
                      tr("Cópia 1/1 Inseto"),
                      () =>
                        once({
                          type: 'manual.copyToken',
                          seat: you,
                          objectId: id,
                          overrides: { power: 1, toughness: 1, colors: ['B', 'G'], subtypes: ['Insect'] },
                        }),
                      { inSub: true, get title() { return tr("uma cópia que é 1/1 Inseto preto e verde (Grist)"); } },
                    )}
                  </>,
                )
              : item('copy', tr("Criar ficha cópia"), () => once({ type: 'manual.copyToken', seat: you, objectId: id }), { kbd: 'copy' }))}

          {onCreateToken &&
            item('token', tr("Criar ficha…"), () => {
              onClose();
              onCreateToken(id);
            })}

          {/* an ability, a trigger, a copy of a spell: any card you see may be the source */}
          {tableMode &&
            submenu('stack-note', tr("Pôr na pilha…"),
              <StackNoteForm source={cardName(card)} autoFocus
                onSubmit={(text) => once({ type: 'manual.stackNote', seat: you, text, sourceObjectId: id })} />)}

          {mine && hosts.length > 0 &&
            submenu(
              'attach',
              card.attachedTo === null ? tr("Anexar a") : tr("Anexada a"),
              <>
                {hosts.map((h) =>
                  item(String(h.objectId), cardName(h), () => once({ type: 'manual.attach', seat: you, objectId: id, to: h.objectId }), {
                    inSub: true,
                    hint: view.players[h.controller]?.name,
                    className: h.objectId === card.attachedTo ? 'is-picked' : undefined,
                  }),
                )}
              </>,
              'attach',
            )}
          {mine && onBf && card.attachedTo !== null && item('detach', tr("Desanexar"), () =>
            once({ type: 'manual.attach', seat: you, objectId: id, to: null }),
          )}

          {mine && onBf &&
            alive.length > 1 &&
            submenu(
              'control',
              tr("Dar o controle a"),
              alive
                .filter((p) => p.seat !== card.controller)
                .map((p) =>
                  item(String(p.seat), p.name, () => once({ type: 'manual.setController', seat: you, objectId: id, controller: p.seat }), {
                    inSub: true,
                  }),
                ),
            )}

          {mine && onBf && card.faceDown &&
            item('turn-face-up', tr("Virar para cima"), () => once({ type: 'manual.turnFaceUp', seat: you, objectId: id }), {
              get title() { return tr("mostra a carta a todos; ela continua no campo"); },
              kbd: 'transform',
            })}
          {mine && onBf && !card.faceDown && (def?.faces.length ?? 1) > 1 &&
            item('transform', tr("Transformar"), () => once({ type: 'manual.transform', seat: you, objectId: id }), { kbd: 'transform' })}

          {mine && onBf && (stuck.length > 0
            ? item('untap', tr("Pode desvirar de novo"), () =>
                once(...stuck.map((m): Action => ({ type: 'manual.removeModifier', seat: you, objectId: id, modifierId: m.id }))),
              )
            : item('stuck', tr("Não desvira"), () =>
                once({
                  type: 'manual.addModifier',
                  seat: you,
                  objectId: id,
                  modifier: { flags: ['doesntUntap'], until: null, note: 'does not untap' },
                }),
              ))}
          {mine && (card.zone === 'exile' || card.zone === 'graveyard') &&
            !tableMode &&
            alive.length > 1 &&
            submenu(
              'mayPlay',
              tr("Pode jogar"),
              alive.map((p) => {
                const granted = card.mayPlay?.seat === p.seat;
                return item(
                  String(p.seat),
                  p.name,
                  () =>
                    once({
                      type: 'manual.grantPlay',
                      seat: you,
                      objectId: id,
                      to: granted ? null : p.seat,
                      until: 'yourNextTurn',
                    }),
                  {
                    inSub: true,
                    get hint() { return granted ? tr("tirar") : undefined; },
                    className: granted ? 'is-picked' : undefined,
                    get title() { return tr("até o fim do próximo turno desse jogador"); },
                  },
                );
              }),
            )}
        </div>
      </fieldset>
    </div>
  );
}

/** A submenu beside its row, flipped to the left when the right edge has no room. */
export function Flyout({ anchor, children, onMouseEnter }: { anchor: DOMRect; children: ReactNode; onMouseEnter?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const right = anchor.right + 6;
    setPos({
      left: right + width + MARGIN > window.innerWidth ? Math.max(MARGIN, anchor.left - 6 - width) : right,
      top: Math.max(MARGIN, Math.min(anchor.top - 6, window.innerHeight - height - MARGIN)),
    });
  }, [anchor]);

  return (
    <div ref={ref} role="menu" className="card-menu card-menu--sub" onMouseEnter={onMouseEnter} style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
      {children}
    </div>
  );
}
