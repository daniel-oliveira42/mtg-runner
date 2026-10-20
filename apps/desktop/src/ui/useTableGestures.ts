import { tr } from '../i18n';
/**
 * The hand-played table's pointer, in one place: one gesture at a time, and
 * one action per gesture. A press on a card becomes, by modifiers and by
 * distance:
 *
 *   Ctrl/Cmd-click      → toggles the selection (CardBox; no drag starts)
 *   Alt without Shift   → the zoom (CardZoom; no drag starts)
 *   plain click         → taps/untaps your own permanent (CardBox `onTap`)
 *   drag ≥ 8px          → moves the card — or the selection it belongs to — to
 *                         a zone; a lone Equipment still attaches to a creature
 *                         or comes off onto your empty field
 *   Shift + drag        → draws an arrow from a permanent (or the selected ones)
 *   right-button drag   → the same arrow; a right click that does not move
 *                         still opens the card menu
 *
 * W and A over a card (useCardKeys.ts) aim the same arrow, or an attachment,
 * from the keyboard: it follows the pointer and the next left click lands it.
 * A left click on an arrow you drew erases it (MarkArrows in CombatArrows.tsx).
 *
 * A drag in your own sorted hand stays Hand.tsx's reorder until it leaves the
 * strip, then hands over here (`beginFromHand`); a drag of your permanent
 * inside its section of the field does the same (Board.tsx `useFieldSort`). Empty space is the marquee
 * (useMarqueeSelect.ts). The click that follows a drag is swallowed, and
 * Escape cancels the gesture before it closes anything else.
 *
 * Everything shown while dragging is local: the ghost, the highlighted places
 * and the arrow preview. The table changes once the host accepts the action.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Action, ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { attachmentWouldCycle } from '@mtg-runner/engine';
import { canOpenCardMenu, menuCard } from './CardMenu';
import { handlesCard } from './ownSide';
import { canSnapAttachment, isDraggableAttachment } from './attachmentDrag';
import { objectIdsAt, seatAt } from './CombatArrows';
import { TableGestureStore } from './tableGestureStore';
import { pointerFrame } from './pointerFrame';
import { useDismiss } from './useDismiss';
import {
  alreadyThere,
  dragSources,
  markDropAlive,
  markDropKey,
  markDropOnSeat,
  markDropsOnObject,
  markSpecs,
  markToggle,
  zoneDrop,
  zoneDropForChip,
  type MarkDrop,
  type ZoneDrop,
} from './tableGestures';

const DRAG_THRESHOLD = 8;

/** Where a moving card would land right now. */
export type TransferDrop =
  | { kind: 'zone'; drop: ZoneDrop }
  | { kind: 'attach'; host: ObjectId }
  | { kind: 'detach' };

export type TableGesture =
  | {
      kind: 'transfer';
      sources: ObjectId[];
      /** ghost box, screen coordinates */
      x: number;
      y: number;
      width: number;
      height: number;
      drop: TransferDrop | null;
    }
  | {
      kind: 'arrow';
      sources: ObjectId[];
      /** pointer, screen coordinates */
      x: number;
      y: number;
      drop: MarkDrop | null;
      /** a permanent under the pointer offering both an attack and a block: the player picks one */
      choice: { objectId: ObjectId; drops: MarkDrop[] } | null;
    }
  | {
      /** A over a card: the next click picks the permanent it attaches to */
      kind: 'attach';
      sources: ObjectId[];
      x: number;
      y: number;
      host: ObjectId | null;
    };

interface Live {
  view: PlayerView | null;
  you: Seat;
  enabled: boolean;
  selection: ReadonlySet<ObjectId>;
  act: (action: Action) => void;
  notify: (message: string) => void;
}

/** Ids of every card on screen, in document order — the table's visual order. */
function domOrder(): ObjectId[] {
  return [...document.querySelectorAll<HTMLElement>('[data-object-id]:not([data-reference-card])')].map((el) => Number(el.dataset.objectId));
}

function swallowNextClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', swallow, true);
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
}

/**
 * The menu a right press would open, held while the press may still become an
 * arrow. Windows fires `contextmenu` after the release, macOS and Linux on the
 * press: either way it is swallowed here, and `release` reopens it on the card
 * when the press stayed a click. After a drag, `dropAfterDrag` keeps eating
 * the late one Windows still sends.
 */
function holdContextMenu(el: Element) {
  let seen = false;
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    seen = true;
  };
  window.addEventListener('contextmenu', swallow, true);
  const stop = () => window.removeEventListener('contextmenu', swallow, true);
  return {
    release(at: { x: number; y: number }) {
      stop();
      // not fired yet (Windows): the browser's own one is still on its way
      if (!seen || !el.isConnected) return;
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
    },
    dropAfterDrag() {
      setTimeout(stop, 300);
    },
  };
}

export function useTableGestures(opts: {
  containerRef: RefObject<HTMLElement | null>;
  view: PlayerView | null;
  you: Seat;
  enabled: boolean;
  selection: ReadonlySet<ObjectId>;
  act: (action: Action) => void;
  notify: (message: string) => void;
}) {
  const [store] = useState(() => new TableGestureStore());
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoardSnapshot);
  const live = useRef<Live>(opts);
  live.current = opts;
  const current = useRef<TableGesture | null>(null);
  const teardown = useRef<(() => void) | null>(null);

  const show = useCallback((g: TableGesture | null) => {
    current.current = g;
    store.set(g);
  }, [store]);

  const cancel = useCallback(() => {
    teardown.current?.();
    teardown.current = null;
    show(null);
  }, [show]);

  useDismiss(board.active ? cancel : null);
  useEffect(() => () => teardown.current?.(), []);
  // disconnected, game over, a library session opened: drop whatever is in the air
  useEffect(() => {
    if (!opts.enabled && teardown.current) cancel();
  }, [opts.enabled, cancel]);

  // ---- hit tests ---------------------------------------------------------

  const transferDropAt = (x: number, y: number, sources: readonly ObjectView[]): TransferDrop | null => {
    const { view, you } = live.current;
    if (!view) return null;
    const hits = document.elementsFromPoint(x, y);
    for (const node of hits) {
      const pad = node.closest<HTMLElement>('[data-drop-zone]');
      if (pad) {
        const drop = zoneDrop(pad.dataset.dropZone);
        return drop ? { kind: 'zone', drop } : null;
      }
    }
    const lone = sources.length === 1 ? sources[0]! : null;
    // a lone Equipment keeps snapping onto creatures, or comes off onto your empty field
    if (lone && isDraggableAttachment(lone)) {
      for (const id of objectIdsAt(x, y)) {
        const host = view.battlefield.find((o) => o.objectId === id);
        if (host && canSnapAttachment(lone, host, view.battlefield)) return host.objectId === lone.attachedTo ? null : { kind: 'attach', host: id };
      }
    }
    for (const node of hits) {
      const chip = node.closest<HTMLElement>('[data-zone]');
      if (chip && chip.dataset.zone !== 'hand') {
        const drop = zoneDropForChip(chip.dataset.zone);
        if (drop) return { kind: 'zone', drop };
      }
      if (chip && Number(chip.dataset.zoneSeat) === you) return { kind: 'zone', drop: zoneDrop('hand')! };
      if (node.closest('.seat--you')) {
        if (lone && isDraggableAttachment(lone) && lone.attachedTo !== null) return { kind: 'detach' };
        return { kind: 'zone', drop: zoneDrop('battlefield')! };
      }
    }
    return null;
  };

  const markDropAt = (x: number, y: number, sources: readonly ObjectId[]): Pick<Extract<TableGesture, { kind: 'arrow' }>, 'drop' | 'choice'> => {
    const view = live.current.view;
    if (!view) return { drop: null, choice: null };
    // the Atacar/Bloquear pads over an ambiguous permanent come first
    for (const node of document.elementsFromPoint(x, y)) {
      const pad = node.closest<HTMLElement>('[data-mark-drop]');
      if (!pad) continue;
      const objectId = Number(pad.dataset.markObject);
      const drops = markDropsOnObject(view, objectId, sources);
      return { drop: drops.find((d) => markDropKey(d) === pad.dataset.markDrop) ?? null, choice: drops.length > 1 ? { objectId, drops } : null };
    }
    for (const id of objectIdsAt(x, y)) {
      if (!view.battlefield.some((o) => o.objectId === id)) continue;
      const drops = markDropsOnObject(view, id, sources);
      if (drops.length > 1) return { drop: null, choice: { objectId: id, drops } };
      return { drop: drops[0] ?? null, choice: null };
    }
    const seat = seatAt(x, y);
    return { drop: seat === null ? null : markDropOnSeat(view, seat), choice: null };
  };

  const attachHostAt = (x: number, y: number, sources: readonly ObjectId[]): ObjectId | null => {
    const view = live.current.view;
    if (!view) return null;
    return objectIdsAt(x, y).find((id) => view.battlefield.some((o) => o.objectId === id) &&
      sources.every((source) => !attachmentWouldCycle(source, id, (id) => view.battlefield.find((o) => o.objectId === id)))) ?? null;
  };

  // ---- the gesture once it is a drag --------------------------------------

  const run = useCallback(
    (first: TableGesture, pointerId: number, origin: { x: number; y: number }, offset: { x: number; y: number }, onEnd?: () => void) => {
      teardown.current?.();
      const turn = live.current.view?.turn.number ?? 0;
      const cards = () => {
        const v = live.current.view;
        return v ? first.sources.map((id) => menuCard(v, id)).filter((c): c is ObjectView => !!c) : [];
      };
      const update = (x: number, y: number) => {
        if (first.kind === 'transfer') {
          show({ ...first, x: x - offset.x, y: y - offset.y, drop: transferDropAt(x, y, cards()) });
        } else if (first.kind === 'arrow') {
          show({ ...first, x, y, ...markDropAt(x, y, first.sources) });
        }
      };
      const frame = pointerFrame(update);
      const move = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        e.preventDefault();
        frame.move(e.clientX, e.clientY);
      };
      const up = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        frame.finish(e.clientX, e.clientY);
        const g = current.current;
        teardown.current?.();
        teardown.current = null;
        show(null);
        swallowNextClick();
        if (g) commit(g, turn);
      };
      const stop = () => cancel();
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', stop);
      window.addEventListener('blur', stop);
      teardown.current = () => {
        frame.cancel();
        onEnd?.();
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', stop);
        window.removeEventListener('blur', stop);
      };
      update(origin.x, origin.y);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [show, cancel],
  );

  /** Sends what the gesture ended on, against the view as it is now: an endpoint may have gone meanwhile. */
  const commit = (g: TableGesture, turn: number) => {
    const { view, you, act, notify } = live.current;
    if (!view) return;
    if (g.kind === 'transfer') {
      const drop = g.drop;
      if (!drop) return;
      const still = g.sources.filter((id) => menuCard(view, id));
      const lost = g.sources.length - still.length;
      if (still.length === 0) return notify(tr("as cartas saíram antes de soltar"));
      if (lost > 0) notify(tr("{0} carta{1} saiu antes de soltar", [lost, lost === 1 ? '' : 's']));
      if (drop.kind === 'attach' || drop.kind === 'detach') {
        const to = drop.kind === 'attach' ? drop.host : null;
        if (to !== null && !view.battlefield.some((o) => o.objectId === to)) return;
        act({ type: 'manual.attach', seat: you, objectId: still[0]!, to });
        return;
      }
      const z = drop.drop;
      if (still.length === 1) {
        const card = menuCard(view, still[0]!)!;
        if (alreadyThere(card, z)) return;
        act({ type: 'manual.moveCard', seat: you, objectId: still[0]!, to: z.zone, position: z.position, faceDown: z.faceDown });
        return;
      }
      act({ type: 'manual.moveCards', seat: you, objectIds: still, to: z.zone, position: z.position, faceDown: z.faceDown });
      return;
    }
    if (g.kind === 'attach') {
      const host = g.host;
      if (host === null || !view.battlefield.some((o) => o.objectId === host)) return;
      const still = g.sources.filter((id) => id !== host && view.battlefield.some((o) => o.objectId === id));
      if (still.length === 0) return notify(tr("as permanentes saíram antes de anexar"));
      for (const id of still) act({ type: 'manual.attach', seat: you, objectId: id, to: host });
      return;
    }
    const drop = g.drop;
    if (!drop) return;
    if (!markDropAlive(view, drop)) return notify(tr("o alvo da seta saiu da mesa"));
    const still = g.sources.filter((id) => view.battlefield.some((o) => o.objectId === id));
    const lost = g.sources.length - still.length;
    if (still.length === 0) return notify(tr("as permanentes saíram antes de soltar"));
    if (lost > 0) notify(tr("{0} permanente{1} saiu antes de soltar", [lost, lost === 1 ? '' : 's']));
    const toggle = markToggle(markSpecs(still, drop), view.marks);
    if (!toggle) return;
    act({ type: toggle.op === 'add' ? 'manual.addMarks' : 'manual.removeMarks', seat: you, turn, marks: toggle.marks });
  };

  // ---- a press: waits for the threshold, the click stays a click -----------

  const onPointerDownCapture = useCallback(
    (e: ReactPointerEvent) => {
      const { view, you, enabled, selection } = live.current;
      const right = e.button === 2;
      if (!enabled || !view || (e.button !== 0 && !right) || current.current) return;
      if (e.ctrlKey || e.metaKey || (e.altKey && !e.shiftKey)) return;
      const target = e.target as Element;
      if (target.closest('button, input, textarea, select, a, [data-no-gesture]')) return;
      const el = target.closest<HTMLElement>('[data-object-id]');
      // the inspector and the zoom show a copy of the card: reading it is not grabbing it
      if (!el || el.closest('[data-reference-card]')) return;
      const id = Number(el.dataset.objectId);
      const card = menuCard(view, id);
      if (!card || !canOpenCardMenu(view, you, card)) return;
      const arrow = e.shiftKey || right;
      // off the battlefield a right press is only the card menu
      if (arrow && card.zone !== 'battlefield') return;
      // your own sorted hand reorders on its own and hands the drag over once it leaves the strip
      if (!arrow && el.closest('[data-hand-sortable]')) return;
      // so does your own section of the field (Board.tsx `useFieldSort`), for the card that sorts
      if (!arrow && el.closest('[data-board-sortable]')?.getAttribute('data-board-sortable') === String(id)) return;
      if (arrow) e.preventDefault();
      const rect = el.getBoundingClientRect();
      const start = { x: e.clientX, y: e.clientY };
      const pointerId = e.pointerId;
      const menu = right ? holdContextMenu(el) : null;
      const wait = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
        stopWaiting();
        const sources = arrow
          ? dragSources(view, you, id, selection, domOrder(), (c) => c.zone === 'battlefield')
          : dragSources(view, you, id, selection, domOrder(), (c) => handlesCard(view, you, c));
        if (sources.length === 0) {
          menu?.dropAfterDrag();
          return;
        }
        const first: TableGesture = arrow
          ? { kind: 'arrow', sources, x: ev.clientX, y: ev.clientY, drop: null, choice: null }
          : { kind: 'transfer', sources, x: rect.left, y: rect.top, width: rect.width, height: rect.height, drop: null };
        run(first, pointerId, { x: ev.clientX, y: ev.clientY }, { x: start.x - rect.left, y: start.y - rect.top }, menu?.dropAfterDrag);
      };
      const stopWaiting = () => {
        window.removeEventListener('pointermove', wait);
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', abort);
        window.removeEventListener('blur', abort);
        if (teardown.current === abort) teardown.current = null;
      };
      const release = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        stopWaiting();
        menu?.release(start);
      };
      const abort = () => {
        stopWaiting();
        menu?.dropAfterDrag();
      };
      teardown.current?.();
      teardown.current = abort;
      window.addEventListener('pointermove', wait);
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', abort);
      window.addEventListener('blur', abort);
    },
    [run],
  );

  /** Hand.tsx: a reorder left the strip — from here on it is a move, and it never turns back into a reorder. */
  const beginFromHand = useCallback(
    (id: ObjectId, e: PointerEvent, rect: DOMRect, grab: { x: number; y: number }) => {
      const { view, you, enabled, selection } = live.current;
      if (!enabled || !view || current.current) return;
      const sources = dragSources(view, you, id, selection, domOrder(), (c) => handlesCard(view, you, c));
      if (sources.length === 0) return;
      run(
        { kind: 'transfer', sources, x: rect.left, y: rect.top, width: rect.width, height: rect.height, drop: null },
        e.pointerId,
        { x: e.clientX, y: e.clientY },
        grab,
      );
    },
    [run],
  );

  /**
   * W / A over a card: the arrow (or the attachment) follows the pointer from
   * where it is, and the next left click lands it — anywhere else it lands on
   * nothing. A click on a permanent offering both an attack and a block keeps
   * aiming, for the Atacar/Bloquear pads. Escape cancels.
   */
  const aim = useCallback(
    (kind: 'arrow' | 'attach', sources: ObjectId[], at: { x: number; y: number }) => {
      const { view, enabled } = live.current;
      if (!enabled || !view || current.current || sources.length === 0) return;
      teardown.current?.();
      const turn = view.turn.number;
      const update = (x: number, y: number) =>
        show(
          kind === 'arrow'
            ? { kind: 'arrow', sources, x, y, ...markDropAt(x, y, sources) }
            : { kind: 'attach', sources, x, y, host: attachHostAt(x, y, sources) },
        );
      const frame = pointerFrame(update);
      const move = (e: PointerEvent) => frame.move(e.clientX, e.clientY);
      const down = (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        swallowNextClick();
        frame.finish(e.clientX, e.clientY);
        const g = current.current;
        if (g?.kind === 'arrow' && !g.drop && g.choice) return;
        teardown.current?.();
        teardown.current = null;
        show(null);
        if (g) commit(g, turn);
      };
      const stop = () => cancel();
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerdown', down, true);
      window.addEventListener('blur', stop);
      teardown.current = () => {
        frame.cancel();
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerdown', down, true);
        window.removeEventListener('blur', stop);
      };
      update(at.x, at.y);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [show, cancel],
  );

  return {
    store,
    transfer: board.transfer,
    onPointerDownCapture: opts.enabled ? onPointerDownCapture : undefined,
    beginFromHand: opts.enabled ? beginFromHand : undefined,
    aim,
    cancel,
  };
}
