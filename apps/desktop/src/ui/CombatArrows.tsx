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
import type { ObjectId, PlayerView, Seat, TableMark } from '@mtg-runner/engine';
import {
  isLegalAttack,
  resolveAttackGesture,
  type AttackPointerTarget,
} from './attackAssign';
import {
  arrowShot,
  clamp,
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

/** One arrow ready to draw. `hue` overrides the layer's (a table mark is in its author's). */
type Shot = { key: string; d: string; head: string; drag?: boolean; ok?: boolean; hue?: Seat };

type SeatEdge = { left: number; right: number; width: number; bottom: Point };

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
      box: { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top },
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

/**
 * Card and seat-bar edges relative to `containerRef`, re-measured for a few
 * frames after `key` changes (cards are still flying in) and on resize.
 */
function useEdges(
  containerRef: RefObject<HTMLElement | null>,
  objectIds: readonly ObjectId[],
  seatList: readonly Seat[],
  key: unknown[],
): { edges: Map<ObjectId, CardEdges>; seats: Map<Seat, SeatEdge> } {
  const [edges, setEdges] = useState<Map<ObjectId, CardEdges>>(new Map());
  const [seats, setSeats] = useState<Map<Seat, SeatEdge>>(new Map());
  const live = useRef({ objectIds, seatList });
  live.current = { objectIds, seatList };
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frames = 0;
    let raf = 0;
    const measure = () => {
      setEdges(measureCards(container, live.current.objectIds));
      if (live.current.seatList.length) setSeats(measureSeats(container, live.current.seatList));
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
    // the caller's key lists what its arrows depend on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, ...key]);
  return { edges, seats };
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
  hue?: (source: ObjectId) => Seat | undefined,
): void {
  const live = pack.filter((a) => edges.has(a));
  const froms = live.map((a) => exitToward(edges.get(a)!.box, target));
  const slots = bar ? fanSlotsByX(froms) : fanSlots(froms, target);
  const spread = fanSpreadFor(width, live.length, bar ? {} : { max: 16 });
  live.forEach((source, i) => {
    const from = froms[i]!;
    const slot = slots[i]!;
    const end = bar
      ? { x: clamp(target.x + fanOffset(slot.count, slot.index, spread), bar.left, bar.right), y: target.y }
      : fanEnd(from, target, slot, spread);
    const { d, head } = arrowShot(from, end, 11, slot);
    arrows.push({ key: key(source), d, head, hue: hue?.(source) });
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
 */
function ArrowLayer({ arrows, hue, declared, className }: { arrows: Shot[]; hue: Seat; declared?: boolean; className?: string }) {
  if (arrows.length === 0) return null;
  return (
    <svg className={`combat-arrows${declared ? ' combat-arrows--declared' : ''}${className ? ` ${className}` : ''}`} data-hue={hue} aria-hidden>
      {arrows.map((a) => (
        <g key={a.key} className={`combat-arrows__shot${a.drag ? ' is-drag' : ''}${a.ok ? ' is-ok' : ''}`} data-hue={a.hue}>
          {!a.drag && <path className="combat-arrows__glow" d={a.d} pathLength={1} />}
          <path className="combat-arrows__line" d={a.d} pathLength={a.drag ? undefined : 1} />
          <polygon className="combat-arrows__head" points={a.head} />
        </g>
      ))}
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
  const { edges } = useEdges(containerRef, ids, [], [ids.join(','), block.assignments]);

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
  const idKey = objectIds.join(',');
  const seatList = [...new Set([...attack.canAttack.values()].flat())].sort((a, b) => a - b);
  const seatKey = seatList.join(',');

  const { edges, seats } = useEdges(containerRef, objectIds, seatList, [idKey, seatKey, attack.assignments, attack.walkers]);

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
    fanInto(arrows, edges, notDragged(pack), bar.bottom, bar.width, (a) => `${a}-s${defender}`, bar);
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
      if (legal && bar) to = { x: clamp(drag.at.x, bar.left, bar.right), y: bar.bottom.y };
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
 */
export function MarkArrows({
  containerRef,
  marks,
  preview,
  hue,
}: {
  containerRef: RefObject<HTMLElement | null>;
  marks: readonly TableMark[];
  preview: MarkPreview | null;
  /** the drawing seat: the preview's colour */
  hue: Seat;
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
  const signature = marks.map((m) => `${m.kind}:${m.source}:${markTargetKey(m.target)}`).join('|');
  const { edges, seats } = useEdges(containerRef, objectIds, seatList, [objectIds.join(','), seatList.join(','), signature]);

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
    const by = new Map(g.marks.map((m) => [m.source, m.by]));
    const key = (source: ObjectId) => `${gkey}:${source}`;
    if (g.target.kind === 'player') {
      const bar = seats.get(g.target.seat);
      if (bar) fanInto(arrows, edges, sources, bar.bottom, bar.width, key, bar, (s) => by.get(s));
    } else {
      const into = intoCard(edges, sources, g.target.objectId);
      if (into) fanInto(arrows, edges, sources, into.point, into.width, key, undefined, (s) => by.get(s));
    }
  }

  if (preview) {
    const t = preview.target;
    const bar = t?.kind === 'player' ? seats.get(t.seat) : undefined;
    const card = t?.kind === 'object' ? edges.get(t.objectId) : undefined;
    for (const source of preview.sources) {
      let to = bar ? { x: clamp(preview.at.x, bar.left, bar.right), y: bar.bottom.y } : card ? card.center : preview.at;
      const fromEdge = edges.get(source);
      const from = fromEdge ? exitToward(fromEdge.box, to) : preview.at;
      if (card) to = edgeToward(card.box, from);
      const { d, head } = arrowShot(from, to);
      arrows.push({ key: `drag-${source}`, d, head, drag: true, ok: !!(bar || card) });
    }
  }

  return <ArrowLayer arrows={arrows} hue={hue} declared className="combat-arrows--marks" />;
}
