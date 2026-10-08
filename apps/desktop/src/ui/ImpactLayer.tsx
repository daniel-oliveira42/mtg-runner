/**
 * The table's impacts: one full-screen overlay (pointer-events: none) that
 * turns the events the AnimationQueue is already playing into something worth
 * watching — a spell being cast, an attack going out, damage landing. It never
 * touches a card component: everything is positioned from the DOM the board
 * already rendered (`data-object-id`, the seat bar's life total), so pointer
 * hits, menus and layoutId handoffs stay exactly where they were.
 *
 * Each impact is wind-up → contact → follow-through. The wind-up and contact
 * fit inside the event's hold in animationQueue.ts's `defaultDuration`; the
 * follow-through (number settling and floating off, glow fading) keeps going
 * here after the queue has moved on, so it never slows the game. A new
 * `epoch` (flush, replace: F6, a burst, rewind, viewer change) clears the
 * layer at once — skipped events are never replayed.
 *
 * Beyond the three impacts: an ability or trigger gets a smaller plate (a
 * trigger only the first time that card fires in a turn; after that, its ring
 * and streaks alone), a
 * resolving spell pulses the stack button, a combat hit lunges its attacker at
 * the target, and a card that changes zones flies to where it went — the
 * graveyard, exile, a hand, the library, the command zone — from where it last
 * stood: a creature that dies blanches and then falls into its owner's
 * graveyard, an exiled card burns white on its way out. The board keeps no
 * exit animation, so the layer remembers where each card last was. A token
 * that ceases to exist has nowhere to go and crumbles in place.
 *
 * Settings: every timing divides by `animationSpeed`. `reduced` keeps the
 * same moments with shorter travel, no shake and no sparks; `off` keeps only
 * what carries information (the number, the spell name, who hits whom).
 */
import { motion } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameEvent, ObjectId, PlayerView, Seat, Target } from '@mtg-runner/engine';
import { arrowShot, type Point } from './blockAssign';
import { getSettings, subscribeSettings, type EffectIntensity } from '../game/settings';
import { isDeath, triggerKey } from '../game/pacing';
import { artOf } from '../game/artRegistry';

type Shot = { from: Point; to: Point };
type Box = { left: number; top: number; width: number; height: number };
/** Where a card last stood — the board unmounts a card that leaves at once. */
type Seen = { box: Box; art: string | null; hue: number; tilted: boolean };
/** How a moving card looks on its way: dying, exiled, or just carried. */
type Leave = 'death' | 'exile' | 'plain';

type Fx =
  | { id: number; kind: 'cast'; hue: number; origin: Point; plate: Point; verb: string; name: string; shots: Shot[]; small: boolean; plated: boolean }
  | { id: number; kind: 'hit'; hue: number; from: Point | null; to: Point; label: Point; text: string; tone: 'hurt' | 'heal'; big: boolean }
  | { id: number; kind: 'charge'; hue: number; shots: Shot[] }
  | { id: number; kind: 'move'; hue: number; seen: Seen; to: Box | null; leave: Leave; burst: boolean }
  | { id: number; kind: 'pulse'; hue: number; p: Point };

/** Base timings at speed 1, in ms. Contact always lands inside the queue's hold. */
const T = {
  deathLife: 760,
  moveLift: 130,
  moveTravel: 380,
  moveLife: 820,
  pulseLife: 520,
  castWind: 110,
  castDraw: 180,
  castLife: 1150,
  hitTravel: 160,
  hitStop: 70,
  hitLife: 950,
  chargeWind: 90,
  chargeDraw: 220,
  chargeLife: 760,
};

function center(r: DOMRect): Point {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function visible(el: Element | null): DOMRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

function objectEl(id: ObjectId | null): Element | null {
  if (id === null) return null;
  for (const el of document.querySelectorAll(`.table [data-object-id="${id}"]`)) {
    if (visible(el)) return el;
  }
  return null;
}

/**
 * A seat's pile on screen (data-zone in Board.tsx and SidebarSeats.tsx). A
 * pile can show in more than one place — the seat bar and the sidebar chip —
 * and the smaller one is the counter itself. A hand is the exception: its
 * row of cards, when the seat shows one, is where a card really goes.
 */
function zoneEl(seat: Seat, zone: string): Element | null {
  const sign = zone === 'hand' ? -1 : 1;
  let best: Element | null = null;
  let score = Infinity;
  for (const el of document.querySelectorAll(`[data-zone="${zone}"][data-zone-seat="${seat}"]`)) {
    const r = visible(el);
    if (r && sign * r.width * r.height < score) {
      best = el;
      score = sign * r.width * r.height;
    }
  }
  return best;
}

function lifeEl(seat: Seat): Element | null {
  return document.querySelector(`.table .playerbar[data-seat="${seat}"] .playerbar__life`);
}

function seatEl(seat: Seat): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.table .playerbar[data-seat="${seat}"]`)?.closest<HTMLElement>('.seat') ?? null;
}

function stackButtonEl(): Element | null {
  return document.querySelector('.table .stack-dock__cta');
}

/** The seat behind an object, wherever the view still shows it. */
function seatOfObject(view: PlayerView, id: ObjectId): Seat | null {
  const onBoard = view.battlefield.find((o) => o.objectId === id);
  if (onBoard) return onBoard.controller;
  const onStack = view.stack.find((s) => s.objectId === id || s.spell?.objectId === id);
  if (onStack) return onStack.controller;
  for (const z of view.zones) {
    for (const c of [...z.graveyard, ...z.exile, ...z.command]) {
      if (!('hidden' in c) && c.objectId === id) return c.controller;
    }
  }
  return null;
}

/**
 * Where a source's streak starts: the card itself when it is on screen, else
 * its controller's life total — a burn spell has already left the stack when
 * its damage lands, and a dies-trigger's source has left the board.
 */
function sourceOrigin(id: ObjectId | null, seat: Seat | null): { p: Point; el: Element | null } | null {
  const el = objectEl(id);
  const r = visible(el);
  if (r) return { p: center(r), el };
  const bar = seat !== null ? visible(lifeEl(seat)) : null;
  return bar ? { p: center(bar), el: null } : null;
}

/** Every visible card's place right now, for the move that may come next. */
function survey(): Map<ObjectId, Seen> {
  const out = new Map<ObjectId, Seen>();
  for (const el of document.querySelectorAll<HTMLElement>('.table :is(.row--board, .row--hand, .stack-dock) [data-object-id]')) {
    const r = visible(el);
    if (!r) continue;
    out.set(Number(el.dataset.objectId), {
      box: { left: r.left, top: r.top, width: r.width, height: r.height },
      art: el.querySelector<HTMLImageElement>('.card__art')?.src ?? null,
      hue: Number(el.dataset.hue ?? 0),
      tilted: el.classList.contains('card--tapped'),
    });
  }
  return out;
}

function hueOf(el: Element | null, fallback: number): number {
  const h = el?.closest('[data-hue]')?.getAttribute('data-hue');
  return h != null ? Number(h) : fallback;
}

/** A card-shaped box of `width` centred on `p` — a pile counter is no card. */
function cardBox(p: Point, width: number): Box {
  const height = width * 1.4;
  return { left: p.x - width / 2, top: p.y - height / 2, width, height };
}

function boxOf(r: DOMRect): Box {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** The card's face after the move, if this viewer may see it. */
function artAfter(view: PlayerView, id: ObjectId): string | null {
  const all = [...view.battlefield, ...view.zones.flatMap((z) => [...z.hand, ...z.graveyard, ...z.exile, ...z.command])];
  const o = all.find((c) => c.objectId === id);
  return o && !('hidden' in o) ? (artOf(o.oracleId, o.faceIndex, o.printId) ?? null) : null;
}

/** Zones whose own counter stands for them, on the owner's side of the table. */
const PILES: ReadonlySet<string> = new Set(['graveyard', 'exile', 'library', 'hand', 'command']);

/**
 * A card leaving one zone for another. Draws stay quiet (the hand already
 * shows them), and so does anything going onto the battlefield or the stack:
 * the cast plate and the board's own layout flight cover those.
 */
function moveFx(e: Extract<GameEvent, { type: 'cardMoved' }>, id: number, view: PlayerView, memory: Memory): Fx | null {
  if (e.from === null || e.from === e.to || e.reason === 'draw') return null;
  if (e.to === 'battlefield' || e.to === 'stack') return null;
  const death = isDeath(e);
  const leave: Leave = e.to === 'exile' ? 'exile' : e.to === 'graveyard' ? 'death' : 'plain';

  // where it was: the card itself, else its pile, else the stack button
  let seen = e.oldObjectId !== null ? memory.seen.get(e.oldObjectId) : undefined;
  if (!seen) {
    const r = e.from === 'stack' ? visible(stackButtonEl()) : PILES.has(e.from) ? visible(zoneEl(e.owner, e.from)) : null;
    if (!r) return null;
    seen = { box: cardBox(center(r), 34), art: null, hue: e.owner, tilted: false };
  }
  const art = artAfter(view, e.newObjectId) ?? seen.art;

  // where it went: the card itself when it shows (your hand), else its pile
  let to: Box | null = null;
  if (!e.ceased) {
    const own = visible(objectEl(e.newObjectId));
    const pile = visible(zoneEl(e.owner, e.to)) ?? visible(lifeEl(e.owner));
    to = own ? boxOf(own) : pile ? cardBox(center(pile), Math.min(30, seen.box.width * 0.4)) : null;
  }
  if (!to && !death) return null;
  return { id, kind: 'move', hue: e.owner, seen: { ...seen, art }, to, leave, burst: death || e.from === 'battlefield' };
}

function targetPoint(t: Target): Point | null {
  const r = t.kind === 'object' ? visible(objectEl(t.objectId)) : visible(lifeEl(t.seat));
  return r ? center(r) : null;
}

/**
 * Where a life change's number lands: beside the life total and into the
 * seat's own quadrant (under a bar at the top of the seat, over a bar at its
 * bottom) — never on top of the total it is changing, and never off the edge.
 */
function lifeLabel(seat: Seat, life: DOMRect): Point {
  const area = visible(seatEl(seat));
  const below = !area || life.top < area.top + area.height / 2;
  return { x: life.right + 30, y: below ? life.bottom + 44 : life.top - 44 };
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

interface Memory {
  /** spell/ability object → who put it on the stack */
  owners: Map<ObjectId, Seat>;
  seen: Map<ObjectId, Seen>;
  /** `triggerKey`s already announced with a plate */
  triggers: Set<string>;
}

/** A smaller plate for an ability or trigger, from its source card. */
function abilityFx(id: number, seat: Seat, source: ObjectId | null, verb: string, name: string, targets: Target[], plated = true): Fx | null {
  const area = visible(seatEl(seat));
  const from = sourceOrigin(source, seat);
  if (!area || !from) return null;
  return {
    id,
    kind: 'cast',
    hue: seat,
    origin: from.p,
    plate: { x: area.left + area.width / 2, y: area.top + area.height * 0.42 },
    verb,
    name,
    shots: targets.flatMap((t) => {
      const to = targetPoint(t);
      return to ? [{ from: from.p, to }] : [];
    }),
    small: true,
    plated,
  };
}

/** Read the DOM for one event; null when nothing on screen to hit. */
function impactFor(e: GameEvent, id: number, active: Seat, view: PlayerView, memory: Memory): Fx | null {
  switch (e.type) {
    case 'spellCast': {
      const bar = visible(lifeEl(e.seat));
      const seat = visible(seatEl(e.seat));
      if (!bar || !seat) return null;
      const origin = center(bar);
      const shots = e.targets.flatMap((t) => {
        const to = targetPoint(t);
        return to ? [{ from: origin, to }] : [];
      });
      return {
        id,
        kind: 'cast',
        hue: e.seat,
        origin,
        plate: { x: seat.left + seat.width / 2, y: seat.top + seat.height * 0.42 },
        verb: 'conjura',
        name: e.name,
        shots,
        small: false,
        plated: true,
      };
    }
    case 'abilityActivated':
      return abilityFx(id, e.seat, e.objectId, 'ativa', e.name, e.targets);
    case 'triggerPushed': {
      // the plate tells the table what this trigger is; a card firing again
      // the same turn already told it — ring and streaks are enough
      const key = triggerKey(e, view.turn.number);
      const first = !memory.triggers.has(key);
      memory.triggers.add(key);
      return abilityFx(id, e.controller, e.sourceObjectId, 'gatilho', e.name, e.targets, first);
    }
    case 'spellResolved':
    case 'abilityResolved': {
      const r = visible(stackButtonEl());
      return r ? { id, kind: 'pulse', hue: e.controller, p: center(r) } : null;
    }
    case 'cardMoved':
      // the opening deal and mulligans are a burst of their own (ADR-051)
      return view.turn.number === 0 ? null : moveFx(e, id, view, memory);
    case 'damageDealt': {
      const to = targetPoint(e.target);
      if (!to) return null;
      const seat = e.source !== null ? (seatOfObject(view, e.source) ?? memory.owners.get(e.source) ?? null) : null;
      const from = e.source !== null ? sourceOrigin(e.source, seat) : null;
      const life = e.target.kind === 'player' ? visible(lifeEl(e.target.seat)) : null;
      return {
        id,
        kind: 'hit',
        hue: from?.el ? hueOf(from.el, seat ?? active) : (seat ?? active),
        from: from?.p ?? null,
        to,
        label: e.target.kind === 'player' && life ? lifeLabel(e.target.seat, life) : to,
        text: signed(-e.amount),
        tone: 'hurt',
        big: e.target.kind === 'player',
      };
    }
    case 'lifeChanged': {
      const r = visible(lifeEl(e.seat));
      if (!r || e.delta === 0) return null;
      return {
        id,
        kind: 'hit',
        hue: e.seat,
        from: null,
        to: center(r),
        label: lifeLabel(e.seat, r),
        text: signed(e.delta),
        tone: e.delta < 0 ? 'hurt' : 'heal',
        big: true,
      };
    }
    case 'attackersDeclared': {
      const shots = e.attackers.flatMap((a) => {
        const from = visible(objectEl(a.objectId));
        const to = a.planeswalker !== undefined ? visible(objectEl(a.planeswalker)) : visible(lifeEl(a.defender));
        return from && to ? [{ from: center(from), to: center(to) }] : [];
      });
      return shots.length ? { id, kind: 'charge', hue: e.seat, shots } : null;
    }
    case 'blockersDeclared': {
      const shots = e.blockers.flatMap((b) => {
        const from = visible(objectEl(b.blocker));
        const to = visible(objectEl(b.attacker));
        return from && to ? [{ from: center(from), to: center(to) }] : [];
      });
      return shots.length ? { id, kind: 'charge', hue: e.seat, shots } : null;
    }
    default:
      return null;
  }
}

function lifetime(fx: Fx): number {
  switch (fx.kind) {
    case 'cast':
      return T.castLife;
    case 'hit':
      return T.hitLife;
    case 'charge':
      return T.chargeLife;
    case 'move':
      return fx.to ? T.moveLife : T.deathLife;
    case 'pulse':
      return T.pulseLife;
  }
}

export function ImpactLayer({ event, epoch, view }: { event: GameEvent | null; epoch: number; view: PlayerView }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [fxs, setFxs] = useState<Fx[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const shakes = useRef(new Set<Animation>());
  const memory = useRef<Memory>({ owners: new Map(), seen: new Map(), triggers: new Set() });
  const resurvey = useRef<ReturnType<typeof setTimeout>>(undefined);
  const viewRef = useRef(view);
  viewRef.current = view;
  const active = view.turn.active;

  // A skip (flush/replace) wipes the layer: nothing lingers, nothing replays.
  useEffect(() => {
    for (const t of timers.current) clearTimeout(t);
    timers.current.clear();
    for (const a of shakes.current) a.cancel();
    shakes.current.clear();
    setFxs([]);
  }, [epoch]);

  useEffect(
    () => () => {
      for (const t of timers.current) clearTimeout(t);
      for (const a of shakes.current) a.cancel();
      clearTimeout(resurvey.current);
    },
    [],
  );

  useEffect(() => {
    if (!event) return;
    const mem = memory.current;
    if (event.type === 'spellCast' || event.type === 'abilityActivated') mem.owners.set(event.objectId, event.seat);
    const fx = impactFor(event, nextId.current++, active, viewRef.current, mem);
    // where every card stands now, for a move the next event may bring — and
    // again once the board's layout flights land: a card that just entered is
    // still in the air. A card keeps its last known place until a look finds it.
    const look = () => {
      for (const [k, v] of survey()) {
        mem.seen.delete(k);
        mem.seen.set(k, v);
      }
      if (mem.seen.size > 400) mem.seen = new Map([...mem.seen].slice(-200));
    };
    look();
    clearTimeout(resurvey.current);
    resurvey.current = setTimeout(look, 500);
    if (mem.triggers.size > 200) mem.triggers = new Set([...mem.triggers].slice(-100));
    if (mem.owners.size > 200) mem.owners = new Map([...mem.owners].slice(-100));
    if (!fx) return;
    const speed = settings.animationSpeed;
    // a board wipe moves every creature at once: room for all of them
    setFxs((list) => [...list.slice(-23), fx]);
    const later = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.current.delete(t);
        fn();
      }, ms / speed);
      timers.current.add(t);
    };
    later(lifetime(fx), () => setFxs((list) => list.filter((f) => f.id !== fx.id)));

    // The seat that was hit — and only that seat — shakes, right after the hit-stop.
    if (fx.kind === 'hit' && fx.tone === 'hurt' && settings.effectIntensity === 'full') {
      const seat =
        event.type === 'damageDealt'
          ? event.target.kind === 'player'
            ? seatEl(event.target.seat)
            : (objectEl(event.target.objectId)?.closest<HTMLElement>('.seat') ?? null)
          : event.type === 'lifeChanged'
            ? seatEl(event.seat)
            : null;
      const amount = event.type === 'damageDealt' ? event.amount : event.type === 'lifeChanged' ? -event.delta : 0;
      const contact = (fx.from ? T.hitTravel : 40) + T.hitStop;
      // a combat volley lands several hits on one seat: it shakes once
      const shaking = [...shakes.current].some((a) => (a.effect as KeyframeEffect | null)?.target === seat);
      if (seat && !shaking) {
        const px = Math.min(9, (fx.big ? 3 : 1.5) + amount * 0.6);
        later(contact, () => {
          const anim = seat.animate(
            [
              { transform: 'translate(0, 0)' },
              { transform: `translate(${-px}px, ${px * 0.4}px)` },
              { transform: `translate(${px * 0.8}px, ${-px * 0.3}px)` },
              { transform: `translate(${-px * 0.45}px, ${px * 0.2}px)` },
              { transform: `translate(${px * 0.2}px, 0)` },
              { transform: 'translate(0, 0)' },
            ],
            { duration: 230 / speed, easing: 'ease-out' },
          );
          shakes.current.add(anim);
          anim.onfinish = () => shakes.current.delete(anim);
        });
      }
    }
    // A card lands in its pile: the counter takes it with a small bump (a
    // hand is a whole row of cards, not a counter — it stays put).
    if (fx.kind === 'move' && fx.to && event.type === 'cardMoved' && event.to !== 'hand' && settings.effectIntensity !== 'off') {
      const pile = zoneEl(event.owner, event.to);
      const busy = [...shakes.current].some((a) => (a.effect as KeyframeEffect | null)?.target === pile);
      if (pile instanceof HTMLElement && !busy) {
        later(T.moveLift + T.moveTravel, () => {
          const anim = pile.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)', offset: 0.35 }, { transform: 'scale(1)' }], {
            duration: 260 / speed,
            easing: 'ease-out',
            composite: 'add',
          });
          shakes.current.add(anim);
          anim.onfinish = () => shakes.current.delete(anim);
        });
      }
    }
    // A combat hit: the attacker lunges at what it hits, peaking on contact.
    if (fx.kind === 'hit' && fx.from && event.type === 'damageDealt' && event.combat && settings.effectIntensity !== 'off') {
      const el = objectEl(event.source);
      const dx = fx.to.x - fx.from.x;
      const dy = fx.to.y - fx.from.y;
      const len = Math.hypot(dx, dy);
      if (el instanceof HTMLElement && len > 1) {
        const k = (settings.effectIntensity === 'full' ? 14 : 6) / len;
        const anim = el.animate(
          [
            { transform: 'translate(0, 0)' },
            { transform: `translate(${dx * k}px, ${dy * k}px)`, offset: 0.45 },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 340 / speed, easing: 'cubic-bezier(0.3, 0.7, 0.3, 1)', composite: 'add' },
        );
        shakes.current.add(anim);
        anim.onfinish = () => shakes.current.delete(anim);
      }
    }
    // only the event identity matters: settings/active are read at fire time
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);

  if (fxs.length === 0) return null;
  const speed = settings.animationSpeed;
  const intensity = settings.effectIntensity;
  return (
    <div className="impact-layer" aria-hidden>
      {fxs.map((fx) =>
        fx.kind === 'cast' ? (
          <CastFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
        ) : fx.kind === 'hit' ? (
          <HitFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
        ) : fx.kind === 'charge' ? (
          <ChargeFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
        ) : fx.kind === 'move' ? (
          fx.to ? (
            <MoveFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
          ) : (
            <DeathFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
          )
        ) : (
          <PulseFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
        ),
      )}
    </div>
  );
}

type FxProps<K extends Fx['kind']> = { fx: Extract<Fx, { kind: K }>; speed: number; intensity: EffectIntensity };

/** Keyframe times as fractions of a total, from absolute ms marks. */
function at(total: number, ...marks: number[]): number[] {
  return marks.map((m) => Math.min(1, Math.max(0, m / total)));
}

function Streak({ shot, delay, draw, life, fade, width = 5 }: { shot: Shot; delay: number; draw: number; life: number; fade: number; width?: number }) {
  const { d, head } = arrowShot(shot.from, shot.to, 16);
  return (
    <g className="impact-streak">
      <motion.path
        className="impact-streak__glow"
        d={d}
        style={{ strokeWidth: width * 3.2 }}
        initial={{ pathLength: 0, opacity: 0 }}
        animate={{ pathLength: [0, 0, 1, 1], opacity: [0, 0.9, 0.9, 0] }}
        transition={{ duration: life / 1000, times: at(life, 0, delay, delay + draw, delay + draw + fade), ease: 'easeOut' }}
      />
      <motion.path
        className="impact-streak__core"
        d={d}
        style={{ strokeWidth: width }}
        initial={{ pathLength: 0, opacity: 0 }}
        animate={{ pathLength: [0, 0, 1, 1], opacity: [0, 1, 1, 0] }}
        transition={{ duration: life / 1000, times: at(life, 0, delay, delay + draw, delay + draw + fade), ease: 'easeOut' }}
      />
      <motion.polygon
        className="impact-streak__head"
        points={head}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0, 1, 0] }}
        transition={{ duration: life / 1000, times: at(life, 0, delay + draw * 0.85, delay + draw, delay + draw + fade) }}
      />
    </g>
  );
}

/** A ring at `p`: contracts during the wind-up, then bursts outward on contact. */
function Ring({ p, wind, life, size = 46, thin }: { p: Point; wind: number; life: number; size?: number; thin?: boolean }) {
  return (
    <motion.div
      className={`impact-ring${thin ? ' impact-ring--thin' : ''}`}
      style={{ left: p.x, top: p.y, width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}
      initial={{ scale: 1.7, opacity: 0 }}
      animate={{ scale: [1.7, 0.55, 2.6], opacity: [0, 1, 0] }}
      transition={{ duration: life / 1000, times: [0, Math.min(0.9, wind / life), 1], ease: ['easeIn', 'easeOut'] }}
    />
  );
}

/** `delay` is already scaled by speed, like every ms value the Fx components pass around. */
function Sparks({ p, delay, speed, count = 9, reach = 46, ash }: { p: Point; delay: number; speed: number; count?: number; reach?: number; ash?: boolean }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 2) * 0.3;
        const r = reach * (0.7 + ((i * 37) % 10) / 20);
        return (
          <motion.span
            key={i}
            className={`impact-spark${ash ? ' impact-spark--ash' : ''}`}
            style={{ left: p.x, top: p.y }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 1 }}
            // ash drifts up and lingers; sparks burst and die
            animate={{ x: Math.cos(a) * r, y: Math.sin(a) * r - (ash ? reach * 0.6 : 0), opacity: [0, 1, 0], scale: [1, 1, 0.3] }}
            transition={{ delay: delay / 1000, duration: (ash ? 0.7 : 0.42) / speed, ease: 'easeOut' }}
          />
        );
      })}
    </>
  );
}

function CastFx({ fx, speed, intensity }: FxProps<'cast'>) {
  const life = T.castLife / speed;
  const wind = T.castWind / speed;
  const draw = T.castDraw / speed;
  const travel = intensity === 'full' ? 22 : 10;
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      {fx.shots.length > 0 && (
        <svg className="impact-svg">
          {fx.shots.map((s, i) => (
            <Streak key={i} shot={s} delay={wind} draw={draw} life={life} fade={life - wind - draw} width={fx.small ? 3 : 4} />
          ))}
        </svg>
      )}
      {intensity !== 'off' && <Ring p={fx.origin} wind={wind} life={wind + 420 / speed} size={fx.small ? 44 : 58} thin={fx.small} />}
      {intensity !== 'off' && fx.shots.map((s, i) => <Ring key={i} p={s.to} wind={wind + draw} life={wind + draw + 360 / speed} size={40} thin />)}
      {intensity === 'full' && !fx.small && <Sparks p={fx.origin} delay={wind} speed={speed} count={10} />}
      {fx.plated && <motion.div
        className={`impact-plate${fx.small ? ' impact-plate--small' : ''}`}
        style={{ left: fx.plate.x, top: fx.plate.y }}
        initial={{ opacity: 0, scale: 0.86, y: travel }}
        animate={{ opacity: [0, 0, 1, 1, 0], scale: [0.86, 0.86, 1.1, 1, 0.98], y: [travel, travel, -4, 0, -travel / 2] }}
        transition={{ duration: life / 1000, times: at(life, 0, wind * 0.5, wind + 90 / speed, wind + 220 / speed, life), ease: 'easeOut' }}
      >
        <span className="impact-plate__verb">{fx.verb}</span>
        <span className="impact-plate__name">{fx.name}</span>
      </motion.div>}
    </div>
  );
}

function HitFx({ fx, speed, intensity }: FxProps<'hit'>) {
  const life = T.hitLife / speed;
  const travel = (fx.from ? T.hitTravel : 40) / speed;
  const stop = T.hitStop / speed;
  const float = intensity === 'full' ? 34 : intensity === 'reduced' ? 14 : 8;
  // wind-up small → contact pops past full size → hit-stop holds it there →
  // settles with an overshoot → readable → floats off
  const marks = at(life, 0, travel, travel + stop, travel + stop + 90 / speed, life * 0.72, life);
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      {fx.from && (
        <svg className="impact-svg">
          <Streak shot={{ from: fx.from, to: fx.to }} delay={0} draw={travel} life={travel + stop + 260 / speed} fade={stop + 260 / speed} width={4} />
        </svg>
      )}
      {intensity !== 'off' && <Ring p={fx.to} wind={travel} life={travel + stop + 380 / speed} size={fx.big ? 70 : 52} />}
      {intensity === 'full' && <Sparks p={fx.to} delay={travel + stop} speed={speed} count={fx.big ? 12 : 8} reach={fx.big ? 64 : 42} />}
      {intensity !== 'off' && fx.tone === 'hurt' && (
        <motion.div
          className="impact-flash"
          style={{ left: fx.to.x, top: fx.to.y }}
          initial={{ opacity: 0, scale: 0.4 }}
          animate={{ opacity: [0, 0, 0.95, 0.95, 0], scale: [0.4, 0.4, 1.15, 1.15, 1.6] }}
          transition={{ duration: (travel + stop + 260 / speed) / 1000, times: at(travel + stop + 260 / speed, 0, travel * 0.8, travel, travel + stop, travel + stop + 260 / speed) }}
        />
      )}
      <motion.div
        className={`impact-number impact-number--${fx.tone}${fx.big ? ' impact-number--big' : ''}`}
        style={{ left: fx.label.x, top: fx.label.y }}
        initial={{ opacity: 0, scale: 0.5, y: 0 }}
        animate={{
          opacity: [0, 0.6, 1, 1, 1, 0],
          scale: [0.5, 0.7, 1.4, 0.92, 1, 1],
          y: [0, 6, 0, -4, -6, -float - (fx.big ? 18 : 6)],
        }}
        transition={{ duration: life / 1000, times: marks, ease: 'easeOut' }}
      >
        {fx.text}
      </motion.div>
    </div>
  );
}

function ChargeFx({ fx, speed, intensity }: FxProps<'charge'>) {
  const life = T.chargeLife / speed;
  const wind = T.chargeWind / speed;
  const draw = T.chargeDraw / speed;
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      <svg className="impact-svg">
        {fx.shots.map((s, i) => (
          <Streak key={i} shot={s} delay={wind + (i * 30) / speed} draw={draw} life={life} fade={life - wind - draw - (i * 30) / speed} width={6} />
        ))}
      </svg>
      {intensity !== 'off' && fx.shots.map((s, i) => <Ring key={`a${i}`} p={s.from} wind={wind} life={wind + 300 / speed} size={44} thin />)}
      {intensity !== 'off' &&
        [...new Map(fx.shots.map((s) => [`${Math.round(s.to.x)},${Math.round(s.to.y)}`, s.to])).values()].map((p, i) => (
          <Ring key={`d${i}`} p={p} wind={wind + draw} life={wind + draw + 380 / speed} size={64} />
        ))}
    </div>
  );
}

/** How each leave is lit: standing, lifting, and on its way. */
const LEAVE_FILTER: Record<Leave, [string, string, string]> = {
  death: ['grayscale(0) brightness(1)', 'grayscale(1) brightness(1.7)', 'grayscale(1) brightness(0.45)'],
  exile: ['grayscale(0) brightness(1)', 'grayscale(0.6) brightness(2.2)', 'grayscale(1) brightness(2.6)'],
  plain: ['grayscale(0) brightness(1)', 'grayscale(0) brightness(1.15)', 'grayscale(0) brightness(1)'],
};

/**
 * A card goes where it went: it lifts where it stood (a dying creature
 * blanches, an exiled card burns white), then arcs over to its pile,
 * shrinking into the counter, which bumps as it lands.
 */
function MoveFx({ fx, speed, intensity }: FxProps<'move'>) {
  const { box, art, tilted } = fx.seen;
  const to = fx.to!;
  const c = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const end = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const dx = end.x - c.x;
  const dy = end.y - c.y;
  const k = Math.max(0.15, to.width / box.width);
  const tilt = tilted ? 9 : 0;
  const face = art ? <img src={art} alt="" draggable={false} /> : <span className="impact-ghost__back" />;
  if (intensity === 'off') {
    return (
      <div className="impact-fx" data-hue={fx.hue}>
        <motion.div
          className="impact-ghost"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height, rotate: tilt }}
          initial={{ opacity: 1, x: 0, y: 0, scale: 1 }}
          animate={{ opacity: [1, 1, 0], x: dx, y: dy, scale: k }}
          transition={{ duration: (T.moveTravel + 60) / speed / 1000, ease: 'easeInOut' }}
        >
          {face}
        </motion.div>
      </div>
    );
  }
  const life = T.moveLife / speed;
  const lift = T.moveLift / speed;
  const travel = T.moveTravel / speed;
  const landed = lift + travel;
  // the flight arcs up and over, never a flat slide across the table
  const arc = Math.min(90, Math.hypot(dx, dy) * 0.18);
  const f = LEAVE_FILTER[fx.leave];
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      <motion.div
        className={`impact-ghost impact-ghost--${fx.leave}`}
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        initial={{ opacity: 1, x: 0, y: 0, scale: 1, rotate: tilt, filter: f[0] }}
        // the last mark is the whole life: keyframes that stop short let the
        // browser ease back to the ghost's base style (a landed card reappearing)
        animate={{
          opacity: [1, 1, 1, 0.9, 0, 0],
          x: [0, 0, dx * 0.5, dx, dx, dx],
          y: [0, intensity === 'full' ? -8 : -3, dy * 0.5 - arc, dy, dy, dy],
          scale: [1, 1.06, (1 + k) / 2, k, k * 0.8, k * 0.8],
          rotate: [tilt, tilt, dx > 0 ? 8 : -8, 0, 0, 0],
          filter: [f[0], f[1], f[2], f[2], f[2], f[2]],
        }}
        transition={{ duration: life / 1000, times: at(life, 0, lift, lift + travel * 0.5, landed, landed + 160 / speed, life), ease: 'easeInOut' }}
      >
        {face}
      </motion.div>
      {fx.burst && <Ring p={c} wind={50 / speed} life={lift + 300 / speed} size={Math.max(box.width, box.height) * 0.9} thin />}
      {intensity === 'full' && fx.burst && fx.leave !== 'plain' && (
        <Sparks p={c} delay={lift} speed={speed} count={fx.leave === 'exile' ? 10 : 8} reach={box.width * 0.6} ash={fx.leave === 'death'} />
      )}
      <Ring p={end} wind={landed} life={landed + 280 / speed} size={36} thin />
    </div>
  );
}

/** A token ceases to exist: its last picture blanches, darkens and crumbles where it stood. */
function DeathFx({ fx, speed, intensity }: FxProps<'move'>) {
  const { box, art, tilted } = fx.seen;
  const c = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const life = T.deathLife / speed;
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      <motion.div
        className="impact-ghost"
        style={{ left: box.left, top: box.top, width: box.width, height: box.height, rotate: tilted ? 9 : 0 }}
        initial={{ opacity: 1, scale: 1, y: 0, filter: 'grayscale(0) brightness(1) blur(0px)' }}
        animate={
          intensity === 'off'
            ? { opacity: 0 }
            : {
                opacity: [1, 1, 0],
                scale: [1, 1.04, 0.9],
                y: [0, 0, intensity === 'full' ? 10 : 4],
                filter: ['grayscale(0) brightness(1) blur(0px)', 'grayscale(1) brightness(1.7) blur(0px)', 'grayscale(1) brightness(0.3) blur(5px)'],
              }
        }
        transition={intensity === 'off' ? { duration: 0.25 / speed } : { duration: life / 1000, times: [0, 0.16, 1], ease: 'easeOut' }}
      >
        {art && <img src={art} alt="" draggable={false} />}
      </motion.div>
      {intensity !== 'off' && <Ring p={c} wind={50 / speed} life={460 / speed} size={Math.max(box.width, box.height) * 0.9} thin />}
      {intensity === 'full' && <Sparks p={c} delay={110 / speed} speed={speed} count={14} reach={box.width * 0.7} ash />}
    </div>
  );
}

/** Something resolved: the stack button answers with a ring. */
function PulseFx({ fx, speed, intensity }: FxProps<'pulse'>) {
  if (intensity === 'off') return null;
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      <Ring p={fx.p} wind={60 / speed} life={T.pulseLife / speed} size={46} thin />
    </div>
  );
}
