import type { TableGesture, TransferDrop } from './useTableGestures';

export type BoardTransfer = Pick<Extract<TableGesture, { kind: 'transfer' }>, 'sources' | 'drop'>;
interface BoardGesture { active: boolean; transfer: BoardTransfer | null }

function dropKey(drop: TransferDrop | null): string {
  if (!drop) return '';
  return drop.kind === 'zone' ? drop.drop.key : drop.kind === 'attach' ? `attach:${drop.host}` : 'detach';
}

/** Pointer coordinates belong to overlays; the board only observes semantic changes. */
export class TableGestureStore {
  private gesture: TableGesture | null = null;
  private board: BoardGesture = { active: false, transfer: null };
  private listeners = new Set<() => void>();
  private boardListeners = new Set<() => void>();

  getSnapshot = () => this.gesture;
  getBoardSnapshot = () => this.board;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  subscribeBoard = (fn: () => void) => { this.boardListeners.add(fn); return () => { this.boardListeners.delete(fn); }; };

  set(gesture: TableGesture | null): void {
    this.gesture = gesture;
    const transfer = gesture?.kind === 'transfer' ? { sources: gesture.sources, drop: gesture.drop } : null;
    const previous = this.board.transfer;
    if (this.board.active !== !!gesture || previous?.sources !== transfer?.sources || dropKey(previous?.drop ?? null) !== dropKey(transfer?.drop ?? null)) {
      this.board = { active: !!gesture, transfer };
      for (const fn of this.boardListeners) fn();
    }
    for (const fn of this.listeners) fn();
  }
}
