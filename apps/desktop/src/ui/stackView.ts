import { tr } from '../i18n';
/**
 * The stack as the dock reads it (StackDock.tsx): top first, each item with
 * its position, who controls it, what kind of thing it is, what it targets
 * and the card it came from — all looked up in the view, nothing decided.
 */
import { visibleObjects, type ObjectId, type ObjectView, type PlayerView, type Seat, type StackItem } from '@mtg-runner/engine';

export type StackKind = StackItem['kind'];

export const STACK_KIND_LABEL: Record<StackKind, string> = {
  get spell() { return tr("Mágica"); },
  get triggered() { return tr("Gatilho"); },
  get activated() { return tr("Habilidade"); },
  get note() { return tr("Nota"); },
};

export interface StackTarget {
  label: string;
  /** a player target, or the controller of an object target */
  hue: Seat | null;
}

export interface StackEntry {
  stackId: number;
  /** 1 = the top, the next to resolve */
  position: number;
  resolvesNext: boolean;
  kind: StackKind;
  controller: Seat;
  controllerName: string;
  name: string;
  description: string;
  targets: StackTarget[];
  x: number;
  scripted: boolean;
  /** the spell itself (rendered as the card), or null for an ability */
  spell: ObjectView | null;
  /** an ability's or a note's source when it is still somewhere visible — for its art */
  source: ObjectView | null;
}

export function stackEntries(view: PlayerView): StackEntry[] {
  const objects = visibleObjects(view);
  const byObject = (id: ObjectId) => objects.find((o) => o.objectId === id) ?? null;
  const nameOf = (seat: Seat) => view.players[seat]?.name ?? tr("assento {0}", [seat]);
  return [...view.stack].reverse().map((item, i): StackEntry => {
    const source =
      item.kind === 'spell'
        ? null
        : ((item.objectId !== null ? byObject(item.objectId) : null) ??
          (item.cardId !== null ? objects.find((o) => o.cardId === item.cardId) : undefined) ??
          null);
    return {
      stackId: item.stackId,
      position: i + 1,
      resolvesNext: i === 0,
      kind: item.kind,
      controller: item.controller,
      controllerName: nameOf(item.controller),
      name: item.name,
      description: item.description,
      targets: item.targets.map((t): StackTarget => {
        if (t.kind === 'player') return { label: nameOf(t.seat), hue: t.seat };
        const o = byObject(t.objectId);
        return { label: o?.name ?? `#${t.objectId}`, hue: o?.controller ?? null };
      }),
      x: item.x,
      scripted: item.scripted,
      spell: item.spell,
      source,
    };
  });
}
