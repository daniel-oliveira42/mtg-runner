/**
 * SVG overlay that draws combat arrows (blocker → attacker, or attacker →
 * defender). Pointer gestures live in `useBlockPointer` / `useAttackPointer`
 * (wired on `.table__body`) so React keeps the listener across Fast Refresh —
 * a mount-only window listener would go silent after HMR.
 *
 * The drawing itself — measuring cards and seat bars, finding what is under
 * the pointer, fanning several arrows into one target, the curve and its head,
 * the live preview — is shared: the scripted declaration (`CombatArrows`,
 * `AttackArrows`) and the hand-played table's marks (`MarkArrows`) each hand
 * it their own links. Neither borrows the other's data: the table has no
 * legal-target lists and no pending combat.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { tr } from '../i18n';
import type { ObjectId, PlayerView, Seat, TableMark } from '@mtg-runner/engine';
import {
  isLegalAttack,
  resolveAttackGesture,
  type AttackPointerTarget,
} from './attackAssign';
import {
  arrowShot,
  clamp,
  clipBox,
  edgeToward,
  exitToward,
  fanEnd,
  fanOffset,
  fanSlots,
  fanSpreadFor,
  pickObjectId,
  resolveBlockGesture,
  type Box,
  type FanSlot,
  type Point,
} from './blockAssign';
import type { AttackDrag, AttackInteraction, BlockDrag, BlockInteraction } from './interaction';
import { declaredCombat } from './declaredCombat';

const DRAG_THRESHOLD = 8; // px before a pointer move counts as a drag

type CardEdges = { top: Point; bottom: Point; center: Point; width: number; box: Box };
function fanSlotsByX(froms: Point[]): FanSlot[] {
  const order = froms.map((p, i) => ({ i, x: p.x })).sort((a, b) => a.x - b.x || a.i - b.i);
  const slots: FanSlot[] = new Array(froms.length);
  order.forEach(({ i }, index) => {
    slots[i] = { count: froms.length, index };
  });
  return slots;
}

/**
 * One arrow ready to draw. `hue` overrides the layer's (a table mark is in its
 * author's); `mark` is a table mark the viewer may erase with a click.
 */
type Shot = { key: string; d: string; head: string; drag?: boolean; ok?: boolean; hue?: Seat; mark?: TableMark };

/** A player's bar: its visible box, and its full width for the fan's spread. */
type SeatEdge = { box: Box; width: number };

/** Every card under a screen point, topmost first. */
export function objectIdsAt(x: number, y: number): ObjectId[] {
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

/** The seat bar (`data-seat`) under a screen point. */
export function seatAt(x: number, y: number): Seat | null {
  for (const node of document.elementsFromPoint(x, y)) {
    if (!(node instanceof Element)) continue;
    const host = node.closest('[data-seat]');
    if (!host) continue;
    const seat = Number(host.getAttribute('data-seat'));
    if (Number.isFinite(seat)) return seat as Seat;
  }
  return null;
}

/**
 * The part of `el` the player can see, relative to `container`: its rect cut by
 * every scrolling ancestor up to the container (the seat, a sideways row, the
 * body). A card scrolled out of its seat collapses onto that seat's edge, so
 * its arrow leaves from where the card hides instead of from behind the
 * neighbouring seat.
 */
/** A measurement pass shares rects and clipping styles across all endpoints. */
function geometryPass(container: HTMLElement) {
  const rects = new Map<Element, DOMRect>();
  const clips = new Map<Element, { x: boolean; y: boolean }>();
  const rect = (el: Element) => {
    let value = rects.get(el);
    if (!value) { value = el.getBoundingClientRect(); rects.set(el, value); }
    return value;
  };
  const clip = (el: Element) => {
    let value = clips.get(el);
    if (!value) {
      const style = getComputedStyle(el);
      value = { x: style.overflowX !== 'visible', y: style.overflowY !== 'visible' };
      clips.set(el, value);
    }
    return value;
  };
  return { origin: rect(container), rect, clip };
}
type GeometryPass = ReturnType<typeof geometryPass>;

function visibleBox(el: Element, container: HTMLElement, pass: GeometryPass): Box {
  const { origin } = pass;
  const r = pass.rect(el);
  let box: Box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { x: clipX, y: clipY } = pass.clip(node);
    if (clipX || clipY) {
      const c = pass.rect(node);
      box = clipBox(box, {
        left: clipX ? c.left : -Infinity,
        top: clipY ? c.top : -Infinity,
        right: clipX ? c.right : Infinity,
        bottom: clipY ? c.bottom : Infinity,
      });
    }
    if (node === container) break;
  }
  return { left: box.left - origin.left, top: box.top - origin.top, right: box.right - origin.left, bottom: box.bottom - origin.top };
}

function measureCards(container: HTMLElement, ids: Iterable<ObjectId>, pass: GeometryPass): Map<ObjectId, CardEdges> {
  const out = new Map<ObjectId, CardEdges>();
  for (const id of ids) {
    const el = container.querySelector(`[data-object-id="${id}"]`);
    if (!el) continue;
    const box = visibleBox(el, container, pass);
    const cx = (box.left + box.right) / 2;
    out.set(id, {
      top: { x: cx, y: box.top },
      bottom: { x: cx, y: box.bottom },
      center: { x: cx, y: (box.top + box.bottom) / 2 },
      // the fan's spread follows the whole card, not the slice in view
      width: pass.rect(el).width,
      box,
    });
  }
  return out;
}

function measureSeats(container: HTMLElement, seats: Iterable<Seat>, pass: GeometryPass): Map<Seat, SeatEdge> {
  const out = new Map<Seat, SeatEdge>();
  for (const seat of seats) {
    const el = container.querySelector(`[data-seat="${seat}"]`);
    if (!el) continue;
    const box = visibleBox(el, container, pass);
    out.set(seat, { box, width: pass.rect(el).width });
  }
  return out;
}

/** Same boxes give the same arrows: skip the re-render when nothing moved. */
function sameBoxes<K>(a: ReadonlyMap<K, { box: Box; width: number }>, b: ReadonlyMap<K, { box: Box; width: number }>): boolean {
  if (a.size !== b.size) return false;
  const near = (x: number, y: number) => Math.abs(x - y) < 0.5;
  for (const [k, p] of a) {
    const q = b.get(k);
    if (!q) return false;
    if (!near(p.width, q.width) || !near(p.box.left, q.box.left) || !near(p.box.top, q.box.top)) return false;
    if (!near(p.box.right, q.box.right) || !near(p.box.bottom, q.box.bottom)) return false;
  }
  return true;
}

/**
 * Invalidate on layout/scroll/resize and Motion's transform writes. Only a live
 * pointer needs continuous sampling; settled arrows do no geometry work.
 */
function useEdges(
  containerRef: RefObject<HTMLElement | null>,
  objectIds: readonly ObjectId[],
  seatList: readonly Seat[],
  moving = false,
): { edges: Map<ObjectId, CardEdges>; seats: Map<Seat, SeatEdge> } {
  const [edges, setEdges] = useState<Map<ObjectId, CardEdges>>(new Map());
  const [seats, setSeats] = useState<Map<Seat, SeatEdge>>(new Map());
  const live = useRef({ objectIds, seatList, moving });
  live.current = { objectIds, seatList, moving };
  const objectsKey = objectIds.join(',');
  const seatsKey = seatList.join(',');
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!objectsKey && !seatsKey) {
      setEdges((old) => old.size ? new Map() : old);
      setSeats((old) => old.size ? new Map() : old);
      return;
    }
    let raf: number | null = null;
    let refresh = true;
    let targets: Element[] = [];
    const observeTargets = () => {
      resize.disconnect();
      targets = [
        ...live.current.objectIds.map((id) => container.querySelector(`[data-object-id="${id}"]`)),
        ...live.current.seatList.map((seat) => container.querySelector(`[data-seat="${seat}"]`)),
      ].filter((el): el is Element => el !== null);
      const watched = new Set<Element>([container]);
      for (const target of targets) {
        for (let el: Element | null = target; el; el = el.parentElement) {
          watched.add(el);
          if (el === container) break;
        }
      }
      for (const el of watched) resize.observe(el);
      refresh = false;
    };
    const tick = () => {
      raf = null;
      if (refresh) observeTargets();
      const { objectIds: ids, seatList: list } = live.current;
      const pass = geometryPass(container);
      const nextEdges = measureCards(container, ids, pass);
      const nextSeats = measureSeats(container, list, pass);
      setEdges((prev) => sameBoxes(prev, nextEdges) ? prev : nextEdges);
      setSeats((prev) => sameBoxes(prev, nextSeats) ? prev : nextSeats);
      if (live.current.moving) schedule();
    };
    const schedule = () => { if (raf === null) raf = requestAnimationFrame(tick); };
    const resize = new ResizeObserver(schedule);
    const mutation = new MutationObserver((records) => {
      let changed = false;
      for (const record of records) {
        const el = record.target;
        if (!(el instanceof Element) || el.closest('.combat-arrows')) continue;
        if (record.type === 'childList') {
          // Cards entering/leaving or siblings changing size can shift an endpoint.
          if (el.closest('.card, .player-timers')) continue;
          refresh = true;
          changed = true;
        } else if (el === container || el.contains(container) || targets.some((target) => el.contains(target))) changed = true;
      }
      if (changed) schedule();
    });
    mutation.observe(container.closest('.table') ?? container, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'],
    });
    container.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      resize.disconnect();
      mutation.disconnect();
      container.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [containerRef, objectsKey, seatsKey, moving]);
  return { edges, seats };
}

/**
 * Where arrows aimed at a player end: the middle of their bar, on the side
 * facing the mean of the sources — the bottom of an opponent's bar above your
 * field, the top of your own bar when the arrow comes down at you.
 */
function intoBar(edges: Map<ObjectId, CardEdges>, sources: readonly ObjectId[], bar: SeatEdge): Point {
  const ys = sources.map((s) => edges.get(s)?.center.y).filter((y): y is number => y !== undefined);
  const from = ys.length ? ys.reduce((n, y) => n + y, 0) / ys.length : bar.box.bottom;
  const { left, top, right, bottom } = bar.box;
  return { x: (left + right) / 2, y: from < (top + bottom) / 2 ? top : bottom };
}

/**
 * Arrows from several cards into one target, spread so they don't overlap:
 * tips fan across a card (fanEnd); a seat bar is a wide horizontal edge, so
 * its tips spread along the bar, ordered by the sources' own x so
 * neighbouring arrows don't swap sides.
 */
function fanInto(
  arrows: Shot[],
  edges: Map<ObjectId, CardEdges>,
  pack: readonly ObjectId[],
  target: Point,
  width: number,
  key: (source: ObjectId) => string,
  bar?: SeatEdge,
  meta?: (source: ObjectId) => Pick<Shot, 'hue' | 'mark'>,
): void {
  const live = pack.filter((a) => edges.has(a));
  const froms = live.map((a) => exitToward(edges.get(a)!.box, target));
  const slots = bar ? fanSlotsByX(froms) : fanSlots(froms, target);
  const spread = fanSpreadFor(width, live.length, bar ? {} : { max: 16 });
  live.forEach((source, i) => {
    const from = froms[i]!;
    const slot = slots[i]!;
    const end = bar
      ? { x: clamp(target.x + fanOffset(slot.count, slot.index, spread), bar.box.left, bar.box.right), y: target.y }
      : fanEnd(from, target, slot, spread);
    const { d, head } = arrowShot(from, end, 11, slot);
    arrows.push({ key: key(source), d, head, ...meta?.(source) });
  });
}

/** Where arrows aimed at a card end: its edge facing the mean of their sources. */
function intoCard(edges: Map<ObjectId, CardEdges>, sources: readonly ObjectId[], target: ObjectId): { point: Point; width: number } | null {
  const edge = edges.get(target);
  if (!edge) return null;
  const mean = sources.map((a) => edges.get(a)?.center).filter((p): p is Point => !!p);
  const aim = mean.length ? { x: mean.reduce((n, p) => n + p.x, 0) / mean.length, y: mean.reduce((n, p) => n + p.y, 0) / mean.length } : edge.center;
  return { point: edgeToward(edge.box, aim), width: edge.width };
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

/**
 * The arrows themselves, in the declaring seat's hue (`data-hue`, styles.css).
 * A committed arrow draws itself on from the attacker (`pathLength` = 1, so
 * the dash animation is length-independent) and its head lands last; the live
 * drag preview stays a plain dashed line that follows the pointer.
 *
 * A shot carrying a `mark` is the viewer's own table arrow: a wide invisible
 * stroke over the line (and its head) takes the pointer, and a left press
 * erases it. The layer itself stays click-through, so the cards beside the
 * line keep their clicks.
 */
function ArrowLayer({ arrows, hue, declared, className, onRemove }: {
  arrows: Shot[]; hue: Seat; declared?: boolean; className?: string; onRemove?: (mark: TableMark) => void;
}) {
  if (arrows.length === 0) return null;
  return (
    <svg className={`combat-arrows${declared ? ' combat-arrows--declared' : ''}${className ? ` ${className}` : ''}`} data-hue={hue} aria-hidden>
      {arrows.map((a) => {
        const mark = !a.drag && onRemove ? a.mark : undefined;
        const erase = mark
          ? (e: ReactPointerEvent) => {
              if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
              e.preventDefault();
              e.stopPropagation();
              onRemove!(mark);
            }
          : undefined;
        return (
          <g
            key={a.key}
            className={`combat-arrows__shot${a.drag ? ' is-drag' : ''}${a.ok ? ' is-ok' : ''}${mark ? ' is-removable' : ''}`}
            data-hue={a.hue}
            data-no-gesture={mark ? '' : undefined}
            onPointerDown={erase}
          >
            {mark && <title>{tr("Clique para apagar a seta")}</title>}
            {!a.drag && <path className="combat-arrows__glow" d={a.d} pathLength={1} />}
            <path className="combat-arrows__line" d={a.d} pathLength={a.drag ? undefined : 1} />
            <polygon className="combat-arrows__head" points={a.head} />
            {mark && <path className="combat-arrows__hit" d={a.d} />}
          </g>
        );
      })}
    </svg>
  );
}

interface BlockArrowsProps {
  containerRef: RefObject<HTMLElement | null>;
  block: BlockInteraction;
  drag: BlockDrag | null;
  /** the seat declaring — its hue colours the arrows */
  hue: Seat;
  /** already on the board (DeclaredCombatArrows), not being declared */
  declared?: boolean;
}

export function CombatArrows({ containerRef, block, drag, hue, declared }: BlockArrowsProps) {
  const ids = [...new Set([...block.canBlock.keys(), ...block.attackers, ...block.assignments.keys(), ...block.assignments.values()])].sort(
    (a, b) => a - b,
  );
  const { edges } = useEdges(containerRef, ids, [], !!drag);

  const byAttacker = new Map<ObjectId, ObjectId[]>();
  for (const [blocker, attacker] of block.assignments) {
    const list = byAttacker.get(attacker) ?? [];
    list.push(blocker);
    byAttacker.set(attacker, list);
  }

  const arrows: Shot[] = [];

  for (const [attacker, pack] of byAttacker) {
    const attackerEdge = edges.get(attacker);
    if (!attackerEdge) continue;
    const live = pack.filter((b) => drag?.from !== b && edges.has(b));
    const froms = live.map((b) => exitToward(edges.get(b)!.box, attackerEdge.center));
    const slots = fanSlots(froms, attackerEdge.center);
    const spread = fanSpreadFor(attackerEdge.width, live.length, { max: 16 });
    live.forEach((blocker, i) => {
      const from = froms[i]!;
      const to = fanEnd(from, edgeToward(attackerEdge.box, from), slots[i]!, spread);
      const { d, head } = arrowShot(from, to, 11, slots[i]);
      arrows.push({ key: `${blocker}-${attacker}`, d, head });
    });
  }

  if (drag) {
    const hover = drag.hover;
    const legal = hover !== null && (block.canBlock.get(drag.from)?.includes(hover) ?? false);
    const hoverEdge = hover !== null ? edges.get(hover) : undefined;
    const aim = legal && hoverEdge ? hoverEdge.center : drag.at;
    const fromEdge = edges.get(drag.from);
    const from = fromEdge ? exitToward(fromEdge.box, aim) : drag.at;
    const to = legal && hoverEdge ? edgeToward(hoverEdge.box, from) : drag.at;
    const { d, head } = arrowShot(from, to);
    arrows.push({
      key: 'drag',
      d,
      head,
      drag: true,
      ok: legal,
    });
  }

  return <ArrowLayer arrows={arrows} hue={hue} declared={declared} />;
}

interface AttackArrowsProps {
  containerRef: RefObject<HTMLElement | null>;
  attack: AttackInteraction;
  drag: AttackDrag | null;
  hue: Seat;
  declared?: boolean;
}

export function AttackArrows({ containerRef, attack, drag, hue, declared }: AttackArrowsProps) {

  const objectIds = [
    ...new Set([
      ...attack.canAttack.keys(),
      ...attack.assignments.keys(),
      ...attack.walkers.values(),
      ...attack.planeswalkers.keys(),
    ]),
  ].sort((a, b) => a - b);
  const seatList = [...new Set([...attack.canAttack.values()].flat())].sort((a, b) => a - b);

  const { edges, seats } = useEdges(containerRef, objectIds, seatList, !!drag);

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

  const arrows: Shot[] = [];

  // the attacker being dragged is drawn by the preview instead
  const notDragged = (pack: ObjectId[]) => pack.filter((a) => drag?.from !== a);
  for (const [pw, pack] of byWalker) {
    const into = intoCard(edges, pack, pw);
    if (!into) continue;
    fanInto(arrows, edges, notDragged(pack), into.point, into.width, (a) => `${a}-pw${pw}`);
  }
  for (const [defender, pack] of bySeat) {
    const bar = seats.get(defender);
    if (!bar) continue;
    const shot = notDragged(pack);
    fanInto(arrows, edges, shot, intoBar(edges, shot, bar), bar.width, (a) => `${a}-s${defender}`, bar);
  }

  if (drag) {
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
        const hoverEdge = edges.get(drag.hoverObject);
        if (legal && hoverEdge) to = hoverEdge.center;
      }
    } else if (drag.hoverSeat !== null) {
      legal = isLegalAttack(attack.canAttack, attack.planeswalkers, drag.from, {
        kind: 'player',
        seat: drag.hoverSeat,
      });
      const bar = seats.get(drag.hoverSeat);
      if (legal && bar) to = { x: clamp(drag.at.x, bar.box.left, bar.box.right), y: intoBar(edges, [drag.from], bar).y };
    }
    const fromEdge = edges.get(drag.from);
    const from = fromEdge ? exitToward(fromEdge.box, to) : drag.at;
    const walkerEdge = legal && drag.hoverObject !== null ? edges.get(drag.hoverObject) : undefined;
    if (walkerEdge) to = edgeToward(walkerEdge.box, from);
    const { d, head } = arrowShot(from, to);
    arrows.push({
      key: 'drag',
      d,
      head,
      drag: true,
      ok: legal,
    });
  }

  return <ArrowLayer arrows={arrows} hue={hue} declared={declared} />;
}

const noop = () => {};

/**
 * The combat already on the board, drawn for every seat (spectators too): the
 * active player's attacks in their hue, each defender's blocks in theirs. It
 * reuses the declaration arrows' geometry with a calmer stroke, and stays up
 * from the declaration the queue is showing until combat ends.
 */
export function DeclaredCombatArrows({ containerRef, view }: { containerRef: RefObject<HTMLElement | null>; view: PlayerView }) {
  // the table re-renders on every queue step; the arrows re-measure only when
  // the combat itself changed
  const signature = view.battlefield
    .filter((o) => o.attacking !== null || o.blocking.length > 0)
    .map((o) => `${o.objectId}:${o.controller}:${o.attacking}:${o.attackingPlaneswalker ?? ''}:${o.blocking.join('.')}`)
    .join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const combat = useMemo(() => declaredCombat(view), [signature]);
  if (combat.attacker === null) return null;
  const attack: AttackInteraction = {
    assignments: combat.attacks,
    walkers: combat.walkers,
    canAttack: new Map([...combat.attacks].map(([a, seat]) => [a, [seat]])),
    planeswalkers: combat.planeswalkers,
    armed: null,
    onArm: noop,
    onAssign: noop,
  };
  return (
    <>
      <AttackArrows containerRef={containerRef} attack={attack} drag={null} hue={combat.attacker} declared />
      {[...combat.blocks].map(([seat, assignments]) => (
        <CombatArrows
          key={seat}
          containerRef={containerRef}
          block={{
            assignments,
            canBlock: new Map([...assignments].map(([b, a]) => [b, [a]])),
            attackers: new Set(assignments.values()),
            armed: null,
            onArm: noop,
            onAssign: noop,
          }}
          drag={null}
          hue={seat}
          declared
        />
      ))}
    </>
  );
}

/** The arrow being drawn at the hand-played table: local until the host takes it. */
export interface MarkPreview {
  sources: ObjectId[];
  /** the pointer, relative to the container */
  at: Point;
  target: { kind: 'player'; seat: Seat } | { kind: 'object'; objectId: ObjectId } | null;
}

function markTargetKey(t: TableMark['target']): string {
  return t.kind === 'player' ? `s${t.seat}` : `o${t.objectId}`;
}

/**
 * The hand-played table's arrows (`view.marks`) for every seat: each one in
 * its author's hue, a blocker free to point at several attackers. Nothing here
 * checks a rule — the marks carry no legality and the engine reads none.
 * With `onRemove`, the arrows `hue` drew erase on a click; the others' don't.
 */
export function MarkArrows({
  containerRef,
  marks,
  preview,
  hue,
  onRemove,
}: {
  containerRef: RefObject<HTMLElement | null>;
  marks: readonly TableMark[];
  preview: MarkPreview | null;
  /** the drawing seat: the preview's colour, and the author whose arrows `onRemove` may erase */
  hue: Seat;
  onRemove?: (mark: TableMark) => void;
}) {
  const objectIds = [
    ...new Set([
      ...marks.flatMap((m) => (m.target.kind === 'object' ? [m.source, m.target.objectId] : [m.source])),
      ...(preview?.sources ?? []),
      ...(preview?.target?.kind === 'object' ? [preview.target.objectId] : []),
    ]),
  ].sort((a, b) => a - b);
  const seatList = [
    ...new Set([
      ...marks.flatMap((m) => (m.target.kind === 'player' ? [m.target.seat] : [])),
      ...(preview?.target?.kind === 'player' ? [preview.target.seat] : []),
    ]),
  ].sort((a, b) => a - b);
  const { edges, seats } = useEdges(containerRef, objectIds, seatList, !!preview);

  const arrows: Shot[] = [];
  const groups = new Map<string, { target: TableMark['target']; marks: TableMark[] }>();
  for (const m of marks) {
    const key = `${m.kind}:${markTargetKey(m.target)}`;
    const g = groups.get(key) ?? { target: m.target, marks: [] };
    g.marks.push(m);
    groups.set(key, g);
  }
  for (const [gkey, g] of groups) {
    const sources = g.marks.map((m) => m.source);
    const bySource = new Map(g.marks.map((m) => [m.source, m]));
    const key = (source: ObjectId) => `${gkey}:${source}`;
    const meta = (source: ObjectId) => {
      const m = bySource.get(source);
      return { hue: m?.by, mark: onRemove && m?.by === hue ? m : undefined };
    };
    if (g.target.kind === 'player') {
      const bar = seats.get(g.target.seat);
      if (bar) fanInto(arrows, edges, sources, intoBar(edges, sources, bar), bar.width, key, bar, meta);
    } else {
      const into = intoCard(edges, sources, g.target.objectId);
      if (into) fanInto(arrows, edges, sources, into.point, into.width, key, undefined, meta);
    }
  }

  if (preview) {
    const t = preview.target;
    const bar = t?.kind === 'player' ? seats.get(t.seat) : undefined;
    const card = t?.kind === 'object' ? edges.get(t.objectId) : undefined;
    for (const source of preview.sources) {
      let to = bar ? { x: clamp(preview.at.x, bar.box.left, bar.box.right), y: intoBar(edges, [source], bar).y } : card ? card.center : preview.at;
      const fromEdge = edges.get(source);
      const from = fromEdge ? exitToward(fromEdge.box, to) : preview.at;
      if (card) to = edgeToward(card.box, from);
      const { d, head } = arrowShot(from, to);
      arrows.push({ key: `drag-${source}`, d, head, drag: true, ok: !!(bar || card) });
    }
  }

  return <ArrowLayer arrows={arrows} hue={hue} declared className="combat-arrows--marks" onRemove={onRemove} />;
}
