/**
 * SVG overlay that draws combat arrows (blocker → attacker, or attacker →
 * defender). Pointer gestures live in `useBlockPointer` / `useAttackPointer`
 * (wired on `.table__body`) so React keeps the listener across Fast Refresh —
 * a mount-only window listener would go silent after HMR.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { ObjectId, Seat } from '@mtg-runner/engine';
import {
  isLegalAttack,
  resolveAttackGesture,
  type AttackPointerTarget,
} from './attackAssign';
import {
  arrowShot,
  clamp,
  fanOffset,
  fanSpreadFor,
  pickObjectId,
  resolveBlockGesture,
  type Point,
} from './blockAssign';
import type { AttackDrag, AttackInteraction, BlockDrag, BlockInteraction } from './interaction';

const DRAG_THRESHOLD = 8; // px before a pointer move counts as a drag

type CardEdges = { top: Point; bottom: Point; center: Point; width: number };
type SeatEdge = { left: number; right: number; width: number; bottom: Point };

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

function seatAt(x: number, y: number): Seat | null {
  for (const node of document.elementsFromPoint(x, y)) {
    if (!(node instanceof Element)) continue;
    const host = node.closest('[data-seat]');
    if (!host) continue;
    const seat = Number(host.getAttribute('data-seat'));
    if (Number.isFinite(seat)) return seat as Seat;
  }
  return null;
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
      center: { x: r.left - origin.left + r.width / 2, y: r.top - origin.top + r.height / 2 },
      width: r.width,
    });
  }
  return out;
}

function measureSeats(container: HTMLElement, seats: Iterable<Seat>): Map<Seat, SeatEdge> {
  const origin = container.getBoundingClientRect();
  const out = new Map<Seat, SeatEdge>();
  for (const seat of seats) {
    const el = container.querySelector(`[data-seat="${seat}"]`);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const left = r.left - origin.left;
    // Arrow tips at the bottom edge of opponent bars (above your field).
    out.set(seat, { left, right: left + r.width, width: r.width, bottom: { x: left + r.width / 2, y: r.bottom - origin.top } });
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

function hitAt(
  x: number,
  y: number,
  prefer: ReadonlySet<ObjectId>,
  planeswalkers: ReadonlyMap<ObjectId, Seat>,
): AttackPointerTarget | null {
  const ids = objectIdsAt(x, y);
  const preferred = pickObjectId(ids, prefer);
  if (preferred !== null) {
    if (prefer.has(preferred)) return { kind: 'attacker', objectId: preferred };
    if (planeswalkers.has(preferred)) return { kind: 'planeswalker', objectId: preferred };
  }
  for (const id of ids) {
    if (planeswalkers.has(id)) return { kind: 'planeswalker', objectId: id };
  }
  const seat = seatAt(x, y);
  if (seat !== null) return { kind: 'player', seat };
  return null;
}

export function useAttackPointer(
  containerRef: RefObject<HTMLElement | null>,
  attack: AttackInteraction | undefined,
  onDrag: (d: AttackDrag | null) => void,
): { onPointerDown?: (e: ReactPointerEvent) => void } {
  const attackRef = useRef(attack);
  attackRef.current = attack;
  const onDragRef = useRef(onDrag);
  onDragRef.current = onDrag;

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      const attackNow = attackRef.current;
      const container = containerRef.current;
      if (!attackNow || !container || e.button !== 0) return;

      const candidates = new Set(attackNow.canAttack.keys());
      const start = hitAt(e.clientX, e.clientY, candidates, attackNow.planeswalkers);
      if (start === null) return;
      const onCreature = start.kind === 'attacker' && candidates.has(start.objectId);
      const onDefender = start.kind === 'player' || start.kind === 'planeswalker';
      if (!onCreature && !(onDefender && attackNow.armed !== null)) return;
      if (onCreature) e.preventDefault();

      const originX = e.clientX;
      const originY = e.clientY;
      let moved = false;
      let dragging = false;
      const fromId = onCreature ? start.objectId : attackNow.armed!;

      const local = (ev: PointerEvent) => {
        const r = container.getBoundingClientRect();
        return { x: ev.clientX - r.left, y: ev.clientY - r.top };
      };

      const move = (ev: PointerEvent) => {
        if (!attackRef.current?.canAttack.has(fromId)) return;
        if (Math.hypot(ev.clientX - originX, ev.clientY - originY) >= DRAG_THRESHOLD) {
          moved = true;
          dragging = true;
        }
        if (!dragging) return;
        const hover = hitAt(ev.clientX, ev.clientY, candidates, attackRef.current.planeswalkers);
        onDragRef.current({
          from: fromId,
          hoverSeat: hover?.kind === 'player' ? hover.seat : null,
          hoverObject: hover?.kind === 'planeswalker' ? hover.objectId : null,
          at: local(ev),
        });
      };

      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        const live = attackRef.current;
        if (!live) {
          onDragRef.current(null);
          return;
        }
        const over = hitAt(ev.clientX, ev.clientY, candidates, live.planeswalkers);
        const gesture = resolveAttackGesture({
          start,
          over,
          dragged: moved,
          armed: live.armed,
          assignments: live.assignments,
          canAttack: live.canAttack,
          planeswalkers: live.planeswalkers,
        });
        onDragRef.current(null);
        switch (gesture.kind) {
          case 'assign':
            live.onAssign(gesture.attacker, gesture.target);
            live.onArm(null);
            break;
          case 'unassign':
            live.onAssign(gesture.attacker, null);
            live.onArm(null);
            break;
          case 'arm':
            live.onArm(gesture.attacker);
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

  return { onPointerDown: attack ? onPointerDown : undefined };
}

interface BlockArrowsProps {
  containerRef: RefObject<HTMLElement | null>;
  block: BlockInteraction;
  drag: BlockDrag | null;
}

export function CombatArrows({ containerRef, block, drag }: BlockArrowsProps) {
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
    const attackerEdge = edges.get(attacker);
    const toBase = attackerEdge?.bottom;
    if (!from || !toBase || !attackerEdge) continue;
    const pack = byAttacker.get(attacker) ?? [blocker];
    const spread = fanSpreadFor(attackerEdge.width, pack.length, { max: 16 });
    const to = { x: toBase.x + fanOffset(pack.length, pack.indexOf(blocker), spread), y: toBase.y };
    const { d, head } = arrowShot(from, to);
    arrows.push({ key: `${blocker}-${attacker}`, d, head });
  }

  if (drag) {
    const from = edges.get(drag.from)?.top ?? drag.at;
    const hover = drag.hover;
    const legal = hover !== null && (block.canBlock.get(drag.from)?.includes(hover) ?? false);
    const hoverEdge = hover !== null ? edges.get(hover)?.bottom : undefined;
    const to = legal && hoverEdge ? hoverEdge : drag.at;
    const { d, head } = arrowShot(from, to);
    arrows.push({
      key: 'drag',
      d,
      head,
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

interface AttackArrowsProps {
  containerRef: RefObject<HTMLElement | null>;
  attack: AttackInteraction;
  drag: AttackDrag | null;
}

export function AttackArrows({ containerRef, attack, drag }: AttackArrowsProps) {
  const [edges, setEdges] = useState<Map<ObjectId, CardEdges>>(new Map());
  const [seats, setSeats] = useState<Map<Seat, SeatEdge>>(new Map());

  const objectIds = [
    ...new Set([
      ...attack.canAttack.keys(),
      ...attack.assignments.keys(),
      ...attack.walkers.values(),
      ...attack.planeswalkers.keys(),
    ]),
  ].sort((a, b) => a - b);
  const idKey = objectIds.join(',');
  const seatList = [...new Set([...attack.canAttack.values()].flat())].sort((a, b) => a - b);
  const seatKey = seatList.join(',');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frames = 0;
    let raf = 0;
    const measure = () => {
      setEdges(measureCards(container, objectIds));
      setSeats(measureSeats(container, seatList));
    };
    const tick = () => {
      measure();
      if (frames++ < 24) raf = requestAnimationFrame(tick);
    };
    tick();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // objectIds / seatList rebuilt each render; keys are the stable deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, idKey, seatKey, attack.assignments, attack.walkers]);

  const bySeat = new Map<Seat, ObjectId[]>();
  const byWalker = new Map<ObjectId, ObjectId[]>();
  for (const [attacker, defender] of attack.assignments) {
    const pw = attack.walkers.get(attacker);
    if (pw !== undefined) {
      const list = byWalker.get(pw) ?? [];
      list.push(attacker);
      byWalker.set(pw, list);
    } else {
      const list = bySeat.get(defender) ?? [];
      list.push(attacker);
      bySeat.set(defender, list);
    }
  }

  const arrows: { key: string; d: string; head: string; drag?: boolean; ok?: boolean }[] = [];

  for (const [attacker, defender] of attack.assignments) {
    if (drag?.from === attacker) continue;
    const from = edges.get(attacker)?.top;
    if (!from) continue;
    const pw = attack.walkers.get(attacker);
    if (pw !== undefined) {
      const pwEdge = edges.get(pw);
      if (!pwEdge) continue;
      const pack = byWalker.get(pw) ?? [attacker];
      const spread = fanSpreadFor(pwEdge.width, pack.length, { max: 16 });
      const to = { x: pwEdge.bottom.x + fanOffset(pack.length, pack.indexOf(attacker), spread), y: pwEdge.bottom.y };
      const { d, head } = arrowShot(from, to);
      arrows.push({ key: `${attacker}-pw${pw}`, d, head });
    } else {
      const bar = seats.get(defender);
      if (!bar) continue;
      const pack = bySeat.get(defender) ?? [attacker];
      const spread = fanSpreadFor(bar.width, pack.length);
      const x = clamp(bar.bottom.x + fanOffset(pack.length, pack.indexOf(attacker), spread), bar.left, bar.right);
      const to = { x, y: bar.bottom.y };
      const { d, head } = arrowShot(from, to);
      arrows.push({ key: `${attacker}-s${defender}`, d, head });
    }
  }

  if (drag) {
    const from = edges.get(drag.from)?.top ?? drag.at;
    let legal = false;
    let to = drag.at;
    if (drag.hoverObject !== null) {
      const controller = attack.planeswalkers.get(drag.hoverObject);
      if (controller !== undefined) {
        legal = isLegalAttack(attack.canAttack, attack.planeswalkers, drag.from, {
          kind: 'planeswalker',
          objectId: drag.hoverObject,
          controller,
        });
        const hoverEdge = edges.get(drag.hoverObject)?.bottom;
        if (legal && hoverEdge) to = hoverEdge;
      }
    } else if (drag.hoverSeat !== null) {
      legal = isLegalAttack(attack.canAttack, attack.planeswalkers, drag.from, {
        kind: 'player',
        seat: drag.hoverSeat,
      });
      const bar = seats.get(drag.hoverSeat);
      if (legal && bar) to = { x: clamp(drag.at.x, bar.left, bar.right), y: bar.bottom.y };
    }
    const { d, head } = arrowShot(from, to);
    arrows.push({
      key: 'drag',
      d,
      head,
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
