/**
 * The hand-played table's card keys (tableKeymap.ts) find their cards here:
 * the card whose menu is open, the selection whose batch menu is open, or the
 * card under the pointer — the whole selection when that card is part of it.
 * Copies drawn as a reference (the inspector, the zoom) are not under the
 * pointer for this.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { Action, ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { canOpenCardMenu, menuCard } from './CardMenu';
import { handlesCard } from './ownSide';
import { cardKeyActions, isAimKey, type CardKey } from './tableKeymap';

/** The card under a screen point that a key can act on: the topmost one that is not a reference copy. */
export function keyCardAt(x: number, y: number): ObjectId | null {
  for (const node of document.elementsFromPoint(x, y)) {
    const host = node.closest<HTMLElement>('[data-object-id]');
    if (!host || host.closest('[data-reference-card]')) continue;
    const id = Number(host.dataset.objectId);
    if (Number.isFinite(id)) return id;
  }
  return null;
}

/**
 * Which cards a key acts on. An open menu wins over the pointer, since the
 * pointer is over the menu then; a hovered card that is part of a 2+
 * selection brings the selection along, as its right click does.
 */
export function keyTargets(
  view: PlayerView,
  you: Seat,
  { menuId, batchOpen, selection, hovered }: { menuId: ObjectId | null; batchOpen: boolean; selection: ReadonlySet<ObjectId>; hovered: ObjectId | null },
): ObjectView[] {
  const ids =
    batchOpen ? [...selection]
    : menuId !== null ? [menuId]
    : hovered === null ? []
    : selection.size > 1 && selection.has(hovered) ? [...selection]
    : [hovered];
  return ids.map((id) => menuCard(view, id)).filter((c): c is ObjectView => !!c && canOpenCardMenu(view, you, c));
}

export function useCardKeys(opts: {
  view: PlayerView | null;
  you: Seat;
  enabled: boolean;
  menuId: ObjectId | null;
  batchOpen: boolean;
  selection: ReadonlySet<ObjectId>;
  act: (action: Action) => void;
  closeMenus: () => void;
  /** J: the card's own menu, or the batch menu for a selection, where the card sits */
  openMenu: (cards: ObjectView[], at: { x: number; y: number }) => void;
  aim: ((kind: 'arrow' | 'attach', sources: ObjectId[], at: { x: number; y: number }) => void) | undefined;
}): (kind: CardKey) => boolean {
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const live = useRef(opts);
  live.current = opts;

  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', move, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', move);
    };
  }, []);

  return useCallback((kind: CardKey) => {
    const { view, you, enabled, menuId, batchOpen, selection, act, closeMenus, openMenu, aim } = live.current;
    if (!enabled || !view) return false;
    const at = pointer.current;
    const hovered = at && menuId === null && !batchOpen ? keyCardAt(at.x, at.y) : null;
    const targets = keyTargets(view, you, { menuId, batchOpen, selection, hovered });
    // another seat's card: a key only points at it (W) or copies it as yours (X)
    const cards = kind === 'arrow' || kind === 'copy' ? targets : targets.filter((c) => handlesCard(view, you, c));
    if (cards.length === 0) return false;
    if (isAimKey(kind)) {
      if (kind === 'counters') {
        const el = document.querySelector<HTMLElement>(`[data-object-id="${cards[0]!.objectId}"]:not([data-reference-card])`);
        const r = el?.getBoundingClientRect();
        openMenu(cards, r ? { x: r.right, y: r.top } : at ?? { x: 0, y: 0 });
        return true;
      }
      const onBf = cards.filter((c) => c.zone === 'battlefield').map((c) => c.objectId);
      if (onBf.length === 0 || !aim) return true;
      closeMenus();
      const start = at ?? { x: 0, y: 0 };
      aim(kind, onBf, start);
      return true;
    }
    const actions = cardKeyActions(kind, cards, view, you);
    for (const a of actions) act(a);
    // + and _ come in runs, like the menu's counter steppers: the menu stays open
    if (actions.length > 0 && kind !== 'plusOne' && kind !== 'minusOne') closeMenus();
    return true;
  }, []);
}
