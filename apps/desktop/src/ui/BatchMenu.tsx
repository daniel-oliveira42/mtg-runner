import { tr } from '../i18n';
/**
 * Bulk gestures on more than one card at once. A card joins the selection by
 * ctrl/cmd-click (CardBox.tsx) or the "+ selecionar" toggle in its own
 * right-click menu (CardMenu.tsx); the floating dock below tracks how many are
 * picked. Right-clicking any selected card — or the dock's own button — opens
 * this menu instead of the single-card one (Table.tsx decides which).
 *
 * Every row here is the same `manual.*` action as CardMenu.tsx, just looped
 * over the selection (ADR-004/027) — nothing new on the engine side. Actions
 * that only make sense for one card at a time (attach to a host, an absolute
 * counter count, a card's own assists) stay out; counters move by delta here
 * instead of to a fixed number, since the cards in the batch rarely start at
 * the same count.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type MouseEvent as ReactMouseEvent } from 'react';
import type { Action, ObjectId, ObjectView, PlayerView } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { menuCard, MOVES, STACK_MOVE, Flyout, MARGIN, MenuKey, moveKey } from './CardMenu';
import { handlesCard } from './ownSide';
import { cardKeyLabel, keymapOf, type CardKey } from './tableKeymap';
import { useKeyPrefs } from '../game/keyPrefs';
import { choosingTargets } from './CardActions';
import { useDismiss } from './useDismiss';
import { COUNTER_LABEL } from './format';
import { X } from 'lucide-react';
import { Icon } from './Icon';
import { CounterPicker } from './CounterPicker';
import { KEYWORD_LABEL } from './statusItems';
import { statusIcon } from './CardStatus';

export interface BatchMenuAt {
  x: number;
  y: number;
}

type Sub = { key: string; anchor: DOMRect };
type ItemOpts = { hint?: string; className?: string; title?: string; inSub?: boolean; kbd?: CardKey };

/** The floating pill that tracks the current selection — a "Stack" dock for cards instead of the stack. */
export function BatchDock({
  count,
  onAct,
  onClear,
}: {
  count: number;
  onAct: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  onClear: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="batch-dock">
      <span className="batch-dock__count">
        {count} {count === 1 ? tr("selecionada") : tr("selecionadas")}
      </span>
      <button type="button" className="batch-dock__cta" onClick={onAct}>{tr("Ações")}</button>
      <button type="button" className="batch-dock__clear btn--quiet" title={tr("limpar seleção")} onClick={onClear}>
        <Icon icon={X} size={14} />
      </button>
    </div>
  );
}

export function BatchMenu({
  at,
  ids,
  view,
  table,
  onClose,
  onClear,
}: {
  at: BatchMenuAt;
  ids: ObjectId[];
  view: PlayerView;
  table: Table;
  onClose: () => void;
  /** drops the whole selection — offered alongside "clear" isn't the same as running an action */
  onClear: () => void;
}) {
  // another seat's card in the selection is left out: it is its own player's to handle
  const cards = ids.map((id) => menuCard(view, id)).filter((c): c is ObjectView => !!c && handlesCard(view, table.youSeat, c));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [sub, setSub] = useState<Sub | null>(null);
  const subCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (cards.length < 2) onClose();
  }, [cards.length, onClose]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(MARGIN, Math.min(at.x, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(at.y, window.innerHeight - height - MARGIN)),
    });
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
  if (cards.length < 2) return null;

  const you = table.youSeat;
  const locked = choosingTargets(table);
  const alive = view.players.filter((p) => !p.lost);
  const onBf = cards.filter((c) => c.zone === 'battlefield');
  const stuckIds = new Set(onBf.filter((c) => c.modifiers.some((m) => m.flags?.includes('doesntUntap'))).map((c) => c.objectId));
  const copyable = cards.filter((c) => c.zone !== 'hand');
  const tableMode = view.play === 'table';
  const keyOf = (k: CardKey | undefined) => (tableMode && k ? cardKeyLabel(k, keymap) : undefined);
  const transformable = cards.filter((c) => (view.defs[c.oracleId]?.faces.length ?? 1) > 1);
  const zonesSeen = new Set(cards.map((c) => c.zone));

  // +1/+1 and −1/−1 are offered for any permanent, loyalty for planeswalkers on the battlefield;
  // any counter already on a selected card shows too
  const counterKinds = [
    ...new Set([
      ...(onBf.length ? ['+1/+1', '-1/-1'] : []),
      ...(onBf.some((c) => c.types.includes('Planeswalker')) ? ['loyalty'] : []),
      ...cards.flatMap((c) => Object.entries(c.counters).filter(([, n]) => n > 0).map(([k]) => k)),
    ]),
  ];
  /** Adding a counter kind the card does not have yet: P/T counters only on permanents, loyalty only on planeswalkers there. */
  const counterEligible = (c: ObjectView, kind: string) =>
    (c.counters[kind] ?? 0) > 0 ||
    (kind === '+1/+1' || kind === '-1/-1' ? c.zone === 'battlefield'
      : kind === 'loyalty' ? c.zone === 'battlefield' && c.types.includes('Planeswalker')
      : true);
  const hasKeyword = (k: string) => cards.every((c) => (c.counters[k] ?? 0) > 0);
  // an ability is on or off: on for every selected card, or off for all of them when all had it
  const toggleKeyword = (k: string) => {
    const count = hasKeyword(k) ? 0 : 1;
    apply((c) => ((c.counters[k] ?? 0) > 0) === (count > 0) ? undefined
      : { type: 'manual.setCounters', seat: you, objectId: c.objectId, counter: k, count });
  };

  /** Runs `build` per card, skipping the ones it returns nothing for — a card outside the action's scope. */
  const apply = (build: (c: ObjectView) => Action | Action[] | undefined) => {
    for (const c of cards) {
      const built = build(c);
      if (!built) continue;
      for (const a of Array.isArray(built) ? built : [built]) table.act(a);
    }
  };
  const once = (build: (c: ObjectView) => Action | Action[] | undefined) => {
    apply(build);
    onClose();
  };
  const bump = (kind: string, delta: number) =>
    apply((c) => {
      if (delta < 0 ? !(c.counters[kind] > 0) : !counterEligible(c, kind)) return undefined;
      if (view.play === 'table') return { type: 'manual.adjustCounters', seat: you, objectId: c.objectId, counter: kind, delta };
      const now = c.counters[kind] ?? 0;
      return { type: 'manual.setCounters', seat: you, objectId: c.objectId, counter: kind, count: Math.max(0, now + delta) };
    });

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

  const item = (key: string, label: ReactNode, onClick: () => void, opts: ItemOpts = {}) => (
    <button
      key={key}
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

  const submenu = (key: string, label: string, children: ReactNode) => (
    <div className="card-menu__subwrap" key={key}>
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={sub?.key === key}
        className={`card-menu__item card-menu__item--sub ${sub?.key === key ? 'is-open' : ''}`}
        onMouseEnter={(e) => openSub(key, e)}
        onClick={(e) => openSub(key, e)}
      >
        <span>{label}</span>
        <em className="card-menu__chevron">▸</em>
      </button>
      {sub?.key === key && !locked && <Flyout anchor={sub.anchor} onMouseEnter={cancelSubClose}>{children}</Flyout>}
    </div>
  );

  return (
    <div
      ref={ref}
      role="menu"
      className={`card-menu card-menu--batch ${locked ? 'card-menu--locked' : ''}`}
      style={pos ?? { left: at.x, top: at.y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="card-menu__head">
        <span className="card-menu__head-row">
          <span className="card-menu__name">{cards.length}{' '}{tr("cartas selecionadas")}</span>
          <button type="button" className="card-menu__close" aria-label={tr("Fechar")} title={tr("Fechar (Esc)")} onClick={onClose}>
            ✕
          </button>
        </span>
        <span className="card-menu__where">
          {[...zonesSeen].length > 1 ? tr("múltiplas zonas") : ZONE_NAME[cards[0].zone] ?? cards[0].zone}
        </span>
      </div>
      {locked && <em className="card-menu__warn">{tr("Indisponível enquanto você escolhe alvos")}</em>}

      <fieldset className="card-menu__body" disabled={locked}>
        {onBf.length > 0 && (
          <div className="card-menu__group">
            {onBf.some((c) => !c.tapped) &&
              item('tap-all', tr("Virar ({0})", [onBf.filter((c) => !c.tapped).length]), () =>
                once((c) => (c.zone === 'battlefield' && !c.tapped ? { type: 'manual.tap', seat: you, objectId: c.objectId, tapped: true } : undefined)),
                { kbd: 'tap' },
              )}
            {onBf.some((c) => c.tapped) &&
              item('untap-all', tr("Desvirar ({0})", [onBf.filter((c) => c.tapped).length]), () =>
                once((c) => (c.zone === 'battlefield' && c.tapped ? { type: 'manual.tap', seat: you, objectId: c.objectId, tapped: false } : undefined)),
                // T taps what is untapped first: it untaps only a selection already all tapped
                { kbd: onBf.every((c) => c.tapped) ? 'tap' : undefined },
              )}
            {item('pump', tr("+2/+2 até o fim do turno ({0})", [onBf.length]), () =>
              once((c) =>
                c.zone === 'battlefield'
                  ? { type: 'manual.addModifier', seat: you, objectId: c.objectId, modifier: { power: 2, toughness: 2, until: 'endOfTurn', note: 'manual +2/+2' } }
                  : undefined,
              ),
            )}
            {onBf.some((c) => !stuckIds.has(c.objectId)) &&
              item('stuck', tr("Não desvira"), () =>
                once((c) =>
                  c.zone === 'battlefield' && !stuckIds.has(c.objectId)
                    ? { type: 'manual.addModifier', seat: you, objectId: c.objectId, modifier: { flags: ['doesntUntap'], until: null, note: 'does not untap' } }
                    : undefined,
                ),
              )}
            {stuckIds.size > 0 &&
              item('unstuck', tr("Pode desvirar de novo"), () =>
                once((c) => {
                  const m = c.modifiers.find((m) => m.flags?.includes('doesntUntap'));
                  return m ? { type: 'manual.removeModifier', seat: you, objectId: c.objectId, modifierId: m.id } : undefined;
                }),
              )}
          </div>
        )}

        <div className="card-menu__group">
            <span className="card-menu__label">{tr("Marcadores")}<MenuKey k={keyOf('counters')} /></span>
            {counterKinds.map((k) => KEYWORD_LABEL[k] ? (
              <div key={k} className="card-menu__stepper">
                <span><Icon icon={statusIcon(k)} size={14} />{KEYWORD_LABEL[k]}</span>
                <button type="button" aria-label={tr("tirar {0} de cada", [KEYWORD_LABEL[k]])}
                  onClick={() => apply((c) => (c.counters[k] ?? 0) > 0 ? { type: 'manual.setCounters', seat: you, objectId: c.objectId, counter: k, count: 0 } : undefined)}>
                  ×
                </button>
              </div>
            ) : (
              <div key={k} className="card-menu__stepper">
                <span>{COUNTER_LABEL[k] ?? k}</span>
                <button type="button" aria-label={tr("tirar {0} de cada", [k])} onClick={() => bump(k, -1)}>
                  −
                </button>
                <button type="button" aria-label={tr("pôr {0} em cada", [k])} onClick={() => bump(k, 1)}>
                  +
                </button>
              </div>
            ))}
            {submenu('new-counter', tr("Novo marcador"), <CounterPicker has={hasKeyword} onKeyword={toggleKeyword} onAdd={(counter, delta) => bump(counter, delta)} />)}
        </div>

        {cards.every((c) => c.owner === you && (c.zone === 'hand' || (c.zone === 'exile' && c.faceDown))) && (
          <div className="card-menu__group">
            {item(
              'reveal',
              tr("Revelar selecionadas ({0})", [cards.length]),
              () => {
                table.act({
                  type: 'manual.reveal',
                  seat: you,
                  objectIds: cards.map((c) => c.objectId),
                  to: 'all',
                  until: 'endOfTurn',
                });
                onClose();
              },
              { get title() { return tr("mostra estas cartas para a mesa até o fim do turno"); }, kbd: 'reveal' },
            )}
            {cards.every((c) => c.zone === 'hand') &&
              item(
                'reveal-hand',
                tr("Revelar a mão"),
                () => {
                  table.act({ type: 'manual.revealHand', seat: you, to: 'all' });
                  onClose();
                },
                { get title() { return tr("mostra todas as cartas da sua mão para a mesa até o fim do turno"); } },
              )}
          </div>
        )}

        <div className="card-menu__group">
          {submenu(
            'move',
            tr("Mover para"),
            [...MOVES, ...(tableMode ? [STACK_MOVE] : [])].map((m) =>
              item(
                m.label,
                m.label,
                () =>
                  once((c) =>
                    c.zone !== m.to
                      ? {
                          type: 'manual.moveCard',
                          seat: you,
                          objectId: c.objectId,
                          to: m.to,
                          ...(m.position ? { position: m.position } : {}),
                          ...(m.faceDown ? { faceDown: true } : {}),
                        }
                      : undefined,
                  ),
                { inSub: true, kbd: moveKey(m) },
              ),
            ),
          )}

          {transformable.length > 0 &&
            item('transform', tr("Transformar ({0})", [transformable.length]), () =>
              once((c) => ((view.defs[c.oracleId]?.faces.length ?? 1) > 1 ? { type: 'manual.transform', seat: you, objectId: c.objectId } : undefined)),
              { kbd: 'transform' },
            )}

          {copyable.length > 0 &&
            item('copy', tr("Criar ficha cópia ({0})", [copyable.length]), () =>
              once((c) => (c.zone !== 'hand' ? { type: 'manual.copyToken', seat: you, objectId: c.objectId } : undefined)),
              { kbd: 'copy' },
            )}

          {onBf.length > 0 &&
            alive.length > 1 &&
            submenu(
              'control',
              tr("Dar controle de todas a"),
              alive.map((p) =>
                item(
                  String(p.seat),
                  p.name,
                  () =>
                    once((c) =>
                      c.zone === 'battlefield' && c.controller !== p.seat
                        ? { type: 'manual.setController', seat: you, objectId: c.objectId, controller: p.seat }
                        : undefined,
                    ),
                  { inSub: true },
                ),
              ),
            )}

          {cards.every((c) => c.zone === 'exile' || c.zone === 'graveyard') &&
            view.play !== 'table' &&
            alive.length > 1 &&
            submenu(
              'mayPlay',
              tr("Pode jogar todas"),
              alive.map((p) =>
                item(
                  String(p.seat),
                  p.name,
                  () => once((c) => ({ type: 'manual.grantPlay', seat: you, objectId: c.objectId, to: p.seat, until: 'yourNextTurn' })),
                  { inSub: true },
                ),
              ),
            )}
        </div>

        <div className="card-menu__group">
          {item('clear', tr("Limpar seleção"), () => {
            onClear();
            onClose();
          })}
        </div>
      </fieldset>
    </div>
  );
}

const ZONE_NAME: Record<string, string> = {
  get battlefield() { return tr("no campo"); },
  get hand() { return tr("na mão"); },
  get graveyard() { return tr("no cemitério"); },
  get exile() { return tr("no exílio"); },
  get command() { return tr("na zona de comando"); },
};
