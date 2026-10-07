/**
 * Which open layer Escape closes: menus, popovers, dialogs and sheets push
 * themselves here while open, and only the newest one answers — a card menu
 * opened over a sheet closes before the sheet, a popover before the dialog it
 * sits in. Plain data, no DOM: useDismiss.ts wires it to the keyboard.
 */
export type Dismiss = () => void;

export interface DismissStack {
  /** registers a layer on top; returns its id */
  push(fn: Dismiss): number;
  /** swaps a layer's handler without moving it (a re-render with a fresh closure) */
  update(id: number, fn: Dismiss): void;
  remove(id: number): void;
  /** runs the topmost layer's handler; false when nothing is open */
  dismissTop(): boolean;
  size(): number;
}

export function createDismissStack(): DismissStack {
  const layers: { id: number; fn: Dismiss }[] = [];
  let nextId = 1;
  return {
    push(fn) {
      const id = nextId++;
      layers.push({ id, fn });
      return id;
    },
    update(id, fn) {
      const layer = layers.find((l) => l.id === id);
      if (layer) layer.fn = fn;
    },
    remove(id) {
      const i = layers.findIndex((l) => l.id === id);
      if (i !== -1) layers.splice(i, 1);
    },
    dismissTop() {
      const top = layers.at(-1);
      if (!top) return false;
      top.fn();
      return true;
    },
    size() {
      return layers.length;
    },
  };
}
