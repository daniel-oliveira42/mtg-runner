/**
 * SVG overlay that draws blocker → attacker arrows. The pointer gesture lives
 * in `useBlockPointer` (wired on `.table__body`) so React keeps the listener
 * across Fast Refresh — a mount-only window listener would go silent after HMR.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { ObjectId } from '@mtg-runner/engine';
import {
  arrowheadPoints,
  cubicArrowPath,
  fanOffset,
  pickObjectId,
  resolveBlockGesture,
  type Point,
} from './blockAssign';
import type { BlockDrag, BlockInteraction } from './interaction';

const DRAG_THRESHOLD = 8; // px before a pointer move counts as a drag

interface CombatArrowsProps {
  containerRef: RefObject<HTMLElement | null>;
  block: BlockInteraction;
  drag: BlockDrag | null;
}

type CardEdges = { top: Point; bottom: Point };

function objectIdsAt(x: number, y: number): ObjectId[] {
  const found: ObjectId[] = [];
  for (const node of document.elementsFromPoint(x, y)) {
    if (!(node instanceof Element)) continue;
    const host = node.closest('[data-object-id]');
    if (!host) continue;
    const id = Number(host.getAttribute('data-object-id'));
    if (!Number.isFinite(id) || found.includes(id)) continue;
    found.push(id);
  }
  return found;
}

function measureCards(container: HTMLElement, ids: Iterable<ObjectId>): Map<ObjectId, CardEdges> {
  const origin = container.getBoundingClientRect();
  const out = new Map<ObjectId, CardEdges>();
  for (const id of ids) {
    const el = container.querySelector(`[data-object-id="${id}"]`);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    out.set(id, {
      top: { x: r.left - origin.left + r.width / 2, y: r.top - origin.top },
      bottom: { x: r.left - origin.left + r.width / 2, y: r.bottom - origin.top },
    });
  }
  return out;
}

export function useBlockPointer(
  containerRef: RefObject<HTMLElement | null>,
  block: BlockInteraction | undefined,
  onDrag: (d: BlockDrag | null) => void,
): { onPointerDown?: (e: ReactPointerEvent) => void } {
  const blockRef = useRef(block);
  blockRef.current = block;
  const onDragRef = useRef(onDrag);
  onDragRef.current = onDrag;

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      const blockNow = blockRef.current;
      const container = containerRef.current;
      if (!blockNow || !container || e.button !== 0) return;

      const combatants = new Set<ObjectId>([...blockNow.canBlock.keys(), ...blockNow.attackers]);
      const objectIdAt = (x: number, y: number) => pickObjectId(objectIdsAt(x, y), combatants);
      const startId = objectIdAt(e.clientX, e.clientY);
      if (startId === null) return;
      const onBlocker = blockNow.canBlock.has(startId);
      const onAttacker = blockNow.attackers.has(startId);
      if (!onBlocker && !(onAttacker && blockNow.armed !== null)) return;
      if (onBlocker) e.preventDefault();

      const originX = e.clientX;
      const originY = e.clientY;
      let moved = false;
      let dragging = false;

      const local = (ev: PointerEvent) => {
        const r = container.getBoundingClientRect();
        return { x: ev.clientX - r.left, y: ev.clientY - r.top };
      };

      const move = (ev: PointerEvent) => {
        if (!blockRef.current?.canBlock.has(startId)) return;
        if (Math.hypot(ev.clientX - originX, ev.clientY - originY) >= DRAG_THRESHOLD) {
          moved = true;
          dragging = true;
        }
        if (!dragging) return;
        const hover = objectIdAt(ev.clientX, ev.clientY);
        onDragRef.current({ from: startId, hover: hover === startId ? null : hover, at: local(ev) });
      };

      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        const live = blockRef.current;
        if (!live) {
          onDragRef.current(null);
          return;
        }
        const over = objectIdAt(ev.clientX, ev.clientY);
        const gesture = resolveBlockGesture({
          start: startId,
          over,
          dragged: moved,
          armed: live.armed,
          assignments: live.assignments,
          canBlock: live.canBlock,
          attackers: live.attackers,
        });
        onDragRef.current(null);
        switch (gesture.kind) {
          case 'assign':
            live.onAssign(gesture.blocker, gesture.attacker);
            live.onArm(null);
            break;
          case 'unassign':
            live.onAssign(gesture.blocker, null);
            live.onArm(null);
            break;
          case 'arm':
            live.onArm(gesture.blocker);
            break;
          case 'unarm':
            live.onArm(null);
            break;
          default:
            break;
        }
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    [containerRef],
  );

  return { onPointerDown: block ? onPointerDown : undefined };
}

export function CombatArrows({ containerRef, block, drag }: CombatArrowsProps) {
  const [edges, setEdges] = useState<Map<ObjectId, CardEdges>>(new Map());

  const idKey = [...new Set([...block.canBlock.keys(), ...block.attackers, ...block.assignments.keys(), ...block.assignments.values()])]
    .sort((a, b) => a - b)
    .join(',');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ids = idKey ? idKey.split(',').map(Number) : [];
    let frames = 0;
    let raf = 0;
    const tick = () => {
      setEdges(measureCards(container, ids));
      if (frames++ < 24) raf = requestAnimationFrame(tick);
    };
    tick();
    const ro = new ResizeObserver(() => setEdges(measureCards(container, ids)));
    ro.observe(container);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [containerRef, idKey, block.assignments]);

  const byAttacker = new Map<ObjectId, ObjectId[]>();
  for (const [blocker, attacker] of block.assignments) {
    const list = byAttacker.get(attacker) ?? [];
    list.push(blocker);
    byAttacker.set(attacker, list);
  }

  const arrows: { key: string; d: string; head: string; drag?: boolean; ok?: boolean }[] = [];

  for (const [blocker, attacker] of block.assignments) {
    if (drag?.from === blocker) continue;
    const from = edges.get(blocker)?.top;
    const toBase = edges.get(attacker)?.bottom;
    if (!from || !toBase) continue;
    const pack = byAttacker.get(attacker) ?? [blocker];
    const to = { x: toBase.x + fanOffset(pack.length, pack.indexOf(blocker)), y: toBase.y };
    arrows.push({ key: `${blocker}-${attacker}`, d: cubicArrowPath(from, to), head: arrowheadPoints(to, from) });
  }

  if (drag) {
    const from = edges.get(drag.from)?.top ?? drag.at;
    const hover = drag.hover;
    const legal = hover !== null && (block.canBlock.get(drag.from)?.includes(hover) ?? false);
    const hoverEdge = hover !== null ? edges.get(hover)?.bottom : undefined;
    const to = legal && hoverEdge ? hoverEdge : drag.at;
    arrows.push({
      key: 'drag',
      d: cubicArrowPath(from, to),
      head: arrowheadPoints(to, from),
      drag: true,
      ok: legal,
    });
  }

  if (arrows.length === 0) return null;

  return (
    <svg className="combat-arrows" aria-hidden>
      {arrows.map((a) => (
        <g key={a.key} className={`combat-arrows__shot${a.drag ? ' is-drag' : ''}${a.ok ? ' is-ok' : ''}`}>
          <path className="combat-arrows__line" d={a.d} />
          <polygon className="combat-arrows__head" points={a.head} />
        </g>
      ))}
    </svg>
  );
}
