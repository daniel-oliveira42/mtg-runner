import { tr } from '../i18n';
/**
 * What a gesture at the hand-played table shows while it is in the air, all of
 * it local: the dragged card (with how many and where they would land), the
 * places to drop it — a dock with every zone, so a collapsed sidebar or a card
 * picked out of an open pile still has somewhere to go — and, over a
 * planeswalker that is itself attacking, the "Atacar" / "Bloquear" pads.
 *
 * The board's own places (your field, your hand, the sidebar chips) light up
 * through classes set here on the live DOM, so no zone component has to know
 * a drag exists.
 */
import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Eraser, MoveRight } from 'lucide-react';
import type { ObjectView, PlayerView, Seat, TableMark } from '@mtg-runner/engine';
import { artOf } from '../game/setup';
import { menuCard } from './CardMenu';
import { Icon } from './Icon';
import type { TableGesture } from './useTableGestures';
import type { TableGestureStore } from './tableGestureStore';
import { MarkArrows, type MarkPreview } from './CombatArrows';
import { bandLabel, bandOf, dropMovesAny, MARK_DROP_LABEL, markDropKey, transferSummary, ZONE_DROPS } from './tableGestures';
import { cardName } from './cardFaces';

function sourcesOf(view: PlayerView, ids: readonly number[]): ObjectView[] {
  return ids.map((id) => menuCard(view, id)).filter((c): c is ObjectView => !!c);
}

/** Lights the board's own drop places for the length of a move. */
function useBoardHighlights(view: PlayerView, you: Seat, gesture: TableGesture | null): void {
  const moving = gesture?.kind === 'transfer' ? gesture : null;
  const drop = moving?.drop ?? null;
  const owners = moving ? [...new Set(sourcesOf(view, moving.sources).map((c) => c.owner))].join(',') : '';
  const first = moving ? sourcesOf(view, moving.sources)[0] : undefined;
  const hoverZone = drop?.kind === 'zone' ? drop.drop.zone : null;
  const band = first ? bandOf(first) : null;
  const bandName = first ? bandLabel(first) : '';
  useEffect(() => {
    if (!moving) return;
    const touched: [Element, string][] = [];
    const mark = (el: Element | null, cls: string) => {
      if (!el) return;
      el.classList.add(cls);
      touched.push([el, cls]);
    };
    const field = document.querySelector('.seat--you');
    mark(field, 'is-drop-target');
    mark(document.querySelector(`.row--hand[data-zone-seat="${you}"]`), 'is-drop-target');
    // a card goes to its owner's pile: those owners' chips are the ones that light
    for (const seat of owners.split(',')) {
      for (const el of document.querySelectorAll(`.seatchip[data-zone-seat="${seat}"], .cmdzone[data-zone-seat="${seat}"]`)) mark(el, 'is-drop-target');
    }
    if (hoverZone === 'battlefield' && field) {
      mark(field, 'is-drop-hover');
      field.setAttribute('data-drop-band', band ?? '');
      field.setAttribute('data-drop-label', tr("Campo · {0}", [bandName]));
    }
    if (hoverZone === 'hand') mark(document.querySelector(`.row--hand[data-zone-seat="${you}"]`), 'is-drop-hover');
    if (hoverZone && hoverZone !== 'battlefield' && hoverZone !== 'hand') {
      for (const seat of owners.split(',')) {
        const chip = hoverZone === 'command' ? `.cmdzone[data-zone-seat="${seat}"]` : `.seatchip[data-zone="${hoverZone}"][data-zone-seat="${seat}"]`;
        for (const el of document.querySelectorAll(chip)) mark(el, 'is-drop-hover');
      }
    }
    return () => {
      for (const [el, cls] of touched) el.classList.remove(cls);
      field?.removeAttribute('data-drop-band');
      field?.removeAttribute('data-drop-label');
    };
  }, [!!moving, owners, hoverZone, band, bandName, you]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Only this overlay and the arrow preview subscribe to pointer coordinates.
 * Your own arrows erase on a click, but not while a gesture is in the air: a
 * drag crossing one must not rub it out.
 */
export function TableMarkArrows({ view, you, store, containerRef, onRemove }: {
  view: PlayerView; you: Seat; store: TableGestureStore; containerRef: RefObject<HTMLElement | null>;
  onRemove?: (mark: TableMark) => void;
}) {
  const gesture = useSyncExternalStore(store.subscribe, store.getSnapshot);
  let preview: MarkPreview | null = null;
  const container = containerRef.current;
  if (gesture && gesture.kind !== 'transfer' && container) {
    const r = container.getBoundingClientRect();
    const drop = gesture.kind === 'arrow' ? gesture.drop : null;
    const target: MarkPreview['target'] = gesture.kind === 'attach'
      ? gesture.host === null ? null : { kind: 'object', objectId: gesture.host }
      : drop === null ? null : drop.kind === 'block' ? { kind: 'object', objectId: drop.attacker } : drop.target;
    preview = { sources: gesture.sources, at: { x: gesture.x - r.left, y: gesture.y - r.top }, target };
  }
  return <MarkArrows containerRef={containerRef} marks={view.marks ?? []} preview={preview} hue={you} onRemove={gesture ? undefined : onRemove} />;
}

export function TableDragLayer({ view, you, store }: { view: PlayerView; you: Seat; store: TableGestureStore }) {
  const gesture = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useBoardHighlights(view, you, gesture);
  const active = gesture !== null;
  // no text selection, a grabbing cursor, while anything is in the air
  useEffect(() => {
    if (!active) return;
    document.body.classList.add('is-table-dragging');
    return () => document.body.classList.remove('is-table-dragging');
  }, [active]);
  if (!gesture) return null;
  if (gesture.kind === 'arrow') return gesture.choice ? createPortal(<MarkChoice gesture={gesture} />, document.body) : null;
  // A's attachment draws as an arrow preview (MarkArrows), nothing to carry
  if (gesture.kind === 'attach') return null;
  const cards = sourcesOf(view, gesture.sources);
  const lead = cards[0];
  if (!lead) return null;
  const art = artOf(lead.oracleId, lead.faceIndex, lead.printId);
  const drop = gesture.drop;
  const host = drop?.kind === 'attach' ? view.battlefield.find((o) => o.objectId === drop.host) : undefined;
  const label =
    drop?.kind === 'zone'
      ? transferSummary(view, you, cards, drop.drop)
      : drop?.kind === 'attach'
        ? tr("Encaixar em {0}", [host ? cardName(host) : tr("criatura")])
        : drop?.kind === 'detach'
          ? tr("Soltar equipamento")
          : cards.length > 1
            ? tr("{0} cartas — solte numa zona", [cards.length])
            : tr("Solte numa zona");
  return createPortal(
    <>
      <div className="table-ghost" style={{ left: gesture.x, top: gesture.y, width: gesture.width, height: gesture.height }}>
        {art ? <img src={art} alt="" draggable={false} /> : <div className="table-ghost__fallback">{lead.name}</div>}
        {cards.length > 1 && <b className="table-ghost__count">{cards.length}</b>}
        <span role="status" className={drop ? 'is-ok' : undefined}>
          {label}
        </span>
      </div>
      <nav className="drop-dock" aria-label={tr("Soltar em")}>
        {ZONE_DROPS.map((d) => {
          const live = dropMovesAny(cards, d);
          const hover = drop?.kind === 'zone' && drop.drop.key === d.key;
          return (
            <span
              key={d.key}
              data-drop-zone={live ? d.key : undefined}
              className={`drop-dock__pad${hover ? ' is-hover' : ''}${live ? '' : ' is-off'}`}
              title={live ? d.label : tr("{0} — já está aí", [d.label])}
            >
              {d.label}
            </span>
          );
        })}
      </nav>
    </>,
    document.body,
  );
}

/** Over a permanent that is both a planeswalker and a marked attacker: two labelled halves to drop on. */
function MarkChoice({ gesture }: { gesture: Extract<TableGesture, { kind: 'arrow' }> }) {
  const choice = gesture.choice!;
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const el = document.querySelector(`.table__body [data-object-id="${choice.objectId}"]`);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [choice.objectId]);
  if (!rect) return null;
  return (
    <div className="mark-choice" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}>
      {choice.drops.map((d) => (
        <span
          key={markDropKey(d)}
          data-mark-drop={markDropKey(d)}
          data-mark-object={choice.objectId}
          className={`mark-choice__pad mark-choice__pad--${d.kind}${gesture.drop && markDropKey(gesture.drop) === markDropKey(d) ? ' is-hover' : ''}`}
        >
          {MARK_DROP_LABEL[d.kind]}
        </span>
      ))}
    </div>
  );
}

/** How many arrows are on the table, and the one-click wipe any seat may use. */
export function MarksDock({ count, onClear }: { count: number; onClear?: () => void }) {
  if (count === 0) return null;
  return (
    <div className="marks-dock" role="status">
      <Icon icon={MoveRight} size={13} />
      <span className="marks-dock__count">
        {count}{' '}{tr("seta")}{count === 1 ? '' : 's'}
      </span>
      {onClear && (
        <button type="button" className="marks-dock__clear" onClick={onClear} title={tr("Apagar as setas que você desenhou")}>
          <Icon icon={Eraser} size={12} />{tr("Limpar")}</button>
      )}
    </div>
  );
}
