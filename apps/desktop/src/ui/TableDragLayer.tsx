import { tr } from '../i18n';
/**
 * What a gesture at the hand-played table shows while it is in the air, all of
 * it local: the dragged card (with how many and where they would land), the
 * places to drop it — a dock with every zone, so a collapsed sidebar or a card
 * picked out of an open pile still has somewhere to go — and, over a
 * planeswalker that is itself attacking, the "Atacar" / "Bloquear" pads.
 *
 * The board's own places light up from here too, so no zone component has to
 * know a drag exists: your field and your hand get a dashed card where the
 * card would land, measured on the live DOM; the sidebar chips get classes.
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
import { bandLabel, dropMovesAny, fieldSlotSelectors, MARK_DROP_LABEL, markDropKey, openSectionOf, sectionAfter, transferSummary, ZONE_DROPS } from './tableGestures';
import { CARD_GAP, type BattlefieldSection } from './boardLayout';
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
  const bandName = first ? bandLabel(first) : '';
  useEffect(() => {
    if (!moving) return;
    const touched: [Element, string][] = [];
    const mark = (el: Element | null, cls: string) => {
      if (!el) return;
      el.classList.add(cls);
      touched.push([el, cls]);
    };
    // field and hand show a card silhouette instead (useDropSlots); the field keeps its label
    const field = document.querySelector('.seat--you');
    // a card goes to its owner's pile: those owners' chips are the ones that light
    for (const seat of owners.split(',')) {
      for (const el of document.querySelectorAll(`.seatchip[data-zone-seat="${seat}"], .cmdzone[data-zone-seat="${seat}"]`)) mark(el, 'is-drop-target');
    }
    if (hoverZone === 'battlefield' && field) {
      mark(field, 'is-drop-hover');
      field.setAttribute('data-drop-label', tr("Campo · {0}", [bandName]));
    }
    if (hoverZone && hoverZone !== 'battlefield' && hoverZone !== 'hand') {
      for (const seat of owners.split(',')) {
        const chip = hoverZone === 'command' ? `.cmdzone[data-zone-seat="${seat}"]` : `.seatchip[data-zone="${hoverZone}"][data-zone-seat="${seat}"]`;
        for (const el of document.querySelectorAll(chip)) mark(el, 'is-drop-hover');
      }
    }
    return () => {
      for (const [el, cls] of touched) el.classList.remove(cls);
      field?.removeAttribute('data-drop-label');
    };
  }, [!!moving, owners, hoverZone, bandName]); // eslint-disable-line react-hooks/exhaustive-deps
}

interface SlotRect {
  zone: 'battlefield' | 'hand';
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A card-sized place just past the last card of `holder`, bottoms aligned (an
 * attachment peeks above its host), kept inside the visible part of a row that
 * scrolls sideways. `newLine` (the card's own section is not drawn yet) starts
 * a line under what is there instead; an empty holder puts it at its start, at
 * the dragged size.
 */
function slotAfterLast(holder: Element, size: { width: number; height: number }, zone: SlotRect['zone'], newLine = false): SlotRect | null {
  const cards = holder.querySelectorAll('[data-object-id]');
  const lastCard = cards[cards.length - 1];
  const box = holder.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return null;
  const view = holder.closest('.horizontal-scroll')?.getBoundingClientRect() ?? box;
  if (!lastCard) {
    return { zone, left: box.left + 8, top: box.top + (box.height - size.height) / 2, width: size.width, height: size.height };
  }
  const card = lastCard.getBoundingClientRect();
  if (newLine) {
    const below = Math.max(...[...cards].map((c) => c.getBoundingClientRect().bottom)) + 12;
    return { zone, left: box.left + 8, top: Math.min(below, window.innerHeight - card.height - 4), width: card.width, height: card.height };
  }
  // the pile or stack the last card sits in, so a fanned pile ends where it is drawn
  let end = lastCard;
  while (end.parentElement && end.parentElement !== holder && holder.contains(end.parentElement)) end = end.parentElement;
  const right = end.getBoundingClientRect().right;
  const left = Math.min(right + CARD_GAP, view.right - card.width - 4);
  return { zone, left, top: card.bottom - card.height, width: card.width, height: card.height };
}

/**
 * The open field (every permanent in view): past the last card of the card's
 * section; a section not drawn yet appears before the next one in field order,
 * so its place is that section's line, in the free room at the right — or a
 * new line under everything when it comes last.
 */
function openFieldSlot(field: Element, section: string, landsAbove: boolean, size: { width: number; height: number }): SlotRect | null {
  const own = field.querySelector(`[data-battlefield-section="${section}"] .board-group__cards`);
  if (own) return slotAfterLast(own, size, 'battlefield');
  const present = [...field.querySelectorAll('[data-battlefield-section]')].map((el) => el.getAttribute('data-battlefield-section')!);
  const next = sectionAfter(section as BattlefieldSection['id'], present, landsAbove);
  const anchor = next ? field.querySelector(`[data-battlefield-section="${next}"] [data-object-id]`) : null;
  if (!anchor) return slotAfterLast(field, size, 'battlefield', true);
  const card = anchor.getBoundingClientRect();
  const box = field.getBoundingClientRect();
  return { zone: 'battlefield', left: box.right - card.width - 12, top: card.top, width: card.width, height: card.height };
}

/** Your field's and hand's dashed silhouettes, re-measured as the pointer moves and while the board scrolls or resizes under the drag. */
function useDropSlots(view: PlayerView, you: Seat, gesture: TableGesture | null, landsAbove: boolean): SlotRect[] {
  const moving = gesture?.kind === 'transfer' ? gesture : null;
  const cards = moving ? sourcesOf(view, moving.sources) : [];
  const first = cards[0];
  const toField = !!first && dropMovesAny(cards, { zone: 'battlefield' });
  const toHand = !!first && dropMovesAny(cards, { zone: 'hand' });
  const selectors = first ? fieldSlotSelectors(first).join('|') : '';
  const section = first ? openSectionOf(first) : '';
  const size = moving ? { width: moving.width, height: moving.height } : null;
  const [slots, setSlots] = useState<SlotRect[]>([]);
  useLayoutEffect(() => {
    if (!size) {
      setSlots([]);
      return;
    }
    const measure = () => {
      const out: SlotRect[] = [];
      const seat = document.querySelector('.seat--you');
      const open = seat?.querySelector('.battlefield-field');
      if (toField && open) {
        const slot = openFieldSlot(open, section, landsAbove, size);
        if (slot) out.push(slot);
      } else if (toField && seat) {
        // the compact table: past its own section, else its band, else a new line under the field
        const tries = selectors.split('|');
        const at = tries.findIndex((s) => seat.querySelector(s));
        const holder = at < 0 ? null : at === 0 ? seat.querySelector(`${tries[at]} .board-group__cards`) : seat.querySelector(tries[at]!);
        const slot = holder && slotAfterLast(holder, size, 'battlefield', at >= 2);
        if (slot) out.push(slot);
      }
      const hand = toHand ? document.querySelector(`.row--hand[data-zone-seat="${you}"]`) : null;
      const slot = hand && slotAfterLast(hand, size, 'hand');
      if (slot) out.push(slot);
      setSlots((prev) => (JSON.stringify(prev) === JSON.stringify(out) ? prev : out));
    };
    measure();
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
    // every pointer step too: a card still flying in from the last drop moves the end of its row
  }, [!!size, toField, toHand, selectors, section, landsAbove, you, moving?.x, moving?.y]); // eslint-disable-line react-hooks/exhaustive-deps
  return slots;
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

export function TableDragLayer({ view, you, store, landsAbove = false }: { view: PlayerView; you: Seat; store: TableGestureStore; landsAbove?: boolean }) {
  const gesture = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useBoardHighlights(view, you, gesture);
  const slots = useDropSlots(view, you, gesture, landsAbove);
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
      {slots.map((s) => (
        <div
          key={s.zone}
          aria-hidden="true"
          className={`drop-slot${drop?.kind === 'zone' && drop.drop.zone === s.zone ? ' is-hover' : ''}`}
          style={{ left: s.left, top: s.top, width: s.width, height: s.height }}
        />
      ))}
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
