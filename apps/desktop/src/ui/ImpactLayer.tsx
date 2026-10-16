import { tr } from '../i18n';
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
 * the target, and a card that changes zones flies to where it went. Going to
 * the graveyard or exile is two beats, one after the other: first it dies
 * where it stood (blanches to grey among ashes, or burns white), and only then
 * flies to its owner's pile in the sidebar. The library is a sidebar pile
 * too. A pile out of sight hands the card to the next thing on screen that
 * leads to it: the folded "Zonas" header, then the sidebar's own button in
 * the topbar. A hand takes the card where the seat shows it. A draw is the
 * quick version: the card leaves the library face down, turns over on its way
 * when it is yours, and the real card in hand only shows once it lands. The board keeps no exit animation, so the
 * layer remembers where each card last was. A token that ceases to exist has
 * nowhere to go and crumbles in place.
 *
 * A reveal is its own small ceremony: the cards rise face down out of where
 * they were into a fan over the revealer's quadrant, flip one after another
 * under a "revela" plate, hold to be read, then gather into where the table
 * can still consult them — that seat's "Rev" chip, else the sidebar's
 * Revelações button (RevealSheet.tsx). A card this viewer was not shown
 * never flips.
 *
 * Settings: every timing divides by `animationSpeed`. `reduced` keeps the
 * same moments with shorter travel, no shake and no sparks; `off` keeps only
 * what carries information (the number, the spell name, who hits whom).
 */
import { animate, motion, useMotionValue, useTransform, type MotionValue } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { GameEvent, ObjectId, PlayerView, Seat, Target } from '@mtg-runner/engine';
import { arrowShot, type Point } from './blockAssign';
import { getSettings, subscribeSettings, type EffectIntensity } from '../game/settings';
import { isDeath, triggerKey } from '../game/pacing';
import { artOf } from '../game/artRegistry';
import { revealsWholeHand, visibleObjects } from '../game/narrative';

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
  | { id: number; kind: 'move'; hue: number; seen: Seen; to: Box | null; leave: Leave; burst: boolean; stay: boolean; draw: boolean }
  | { id: number; kind: 'pulse'; hue: number; p: Point }
  | { id: number; kind: 'reveal'; hue: number; seat: Seat; cards: RevealCard[]; plate: Point; name: string; to: Box | null };

/** One card of a reveal: where it rose from, its place in the fan, its face if this viewer may see it. */
type RevealCard = { art: string | null; from: Box; slot: Box; tilt: number };

/** Base timings at speed 1, in ms. Contact always lands inside the queue's hold. */
const T = {
  deathLife: 760,
  /** the card dies where it stood before it flies… */
  moveStay: 440,
  /** …or, just carried, only lifts */
  moveLift: 120,
  moveTravel: 760,
  moveFade: 160,
  /** a draw is frequent: a shorter flight */
  drawTravel: 480,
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
  /** a reveal: rising face down into the fan… */
  revealRise: 220,
  /** …each card flipping, one after another… */
  revealFlip: 300,
  revealStagger: 45,
  /** …read… */
  revealHold: 700,
  /** …and gathered into the reveal archive, one after another */
  revealGather: 30,
  revealCollect: 460,
};

/** Cards a reveal fans out; the plate counts the rest. */
const REVEAL_FAN = 7;

export function center(r: DOMRect): Point {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function visible(el: Element | null): DOMRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

export function objectEl(id: ObjectId | null): Element | null {
  if (id === null) return null;
  for (const el of document.querySelectorAll(`.table [data-object-id="${id}"]`)) {
    if (visible(el)) return el;
  }
  return null;
}

/** Visible and inside the window: a drawer slid away still has a size. */
export function onScreen(el: Element | null): DOMRect | null {
  const r = visible(el);
  return r && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight ? r : null;
}

/** Piles drawn as chips (SidebarSeats.tsx), not as cards on the seat. */
const SIDEBAR_PILES: ReadonlySet<string> = new Set(['library', 'graveyard', 'exile', 'command']);

/** Where those chips live: your own in the sidebar, an opponent's in their seat bar (OpponentStrip.tsx). */
const PILE_CHIPS = ':is(.sidebar, .seat--opponent .playerbar)';

/**
 * Where a seat's pile is on screen (data-zone in Board.tsx and
 * SidebarSeats.tsx). Library, graveyard, exile and command are chips: yours
 * in the sidebar, an opponent's in their bar; with those out of sight, the
 * folded "Zonas" header, then the topbar button that opens the sidebar. A
 * hand is its row of cards when the seat shows one (the largest match), else
 * the seat bar's count.
 */
export function pileAnchor(seat: Seat, zone: string): Element | null {
  const side = SIDEBAR_PILES.has(zone);
  const sign = zone === 'hand' ? -1 : 1;
  let best: Element | null = null;
  let score = Infinity;
  for (const el of document.querySelectorAll(`${side ? `${PILE_CHIPS} ` : ''}[data-zone="${zone}"][data-zone-seat="${seat}"]`)) {
    const r = onScreen(el);
    if (r && sign * r.width * r.height < score) {
      best = el;
      score = sign * r.width * r.height;
    }
  }
  if (best || !side) return best;
  return sidebarFallback();
}

/** The sidebar out of sight: its folded "Zonas" header, else the topbar button that opens it. */
function sidebarFallback(): Element | null {
  const head = document.querySelector('.sidebar .zones-acc:not(.is-open) .zones-acc__head');
  if (onScreen(head)) return head;
  const toggle = document.querySelector('[data-tutorial="sidebar"]');
  return onScreen(toggle) ? toggle : null;
}

/**
 * Where a reveal is kept (SidebarSeats.tsx): the seat's "Rev" chip while the
 * cards are still shown, else the Revelações button, else the sidebar fallback.
 */
function revealAnchor(seat: Seat): Element | null {
  for (const sel of [`${PILE_CHIPS} [data-reveal-seat="${seat}"]`, '.sidebar [data-reveal-archive]']) {
    const el = document.querySelector(sel);
    if (onScreen(el)) return el;
  }
  return sidebarFallback();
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

/** Zones with a counter (or a row) of their own on screen. */
const PILES: ReadonlySet<string> = new Set(['graveyard', 'exile', 'library', 'hand', 'command']);
/** A pile's chip is no card: the card lands this wide and fades into it. */
const LANDING_WIDTH = 36;
/** A drawn card headed for a hand the seat does not show: big enough to follow. */
const DRAW_WIDTH = 56;

/**
 * A card leaving one zone for another. Anything going onto the battlefield or
 * the stack stays quiet: the cast plate and the board's own layout flight
 * cover those. A draw flies from the library to the card in your hand, or to
 * the seat's hand.
 */
function moveFx(e: Extract<GameEvent, { type: 'cardMoved' }>, id: number, view: PlayerView, memory: Memory): Fx | null {
  if (e.from === null || e.from === e.to) return null;
  if (e.to === 'battlefield' || e.to === 'stack') return null;
  const death = isDeath(e);
  const leave: Leave = e.to === 'exile' ? 'exile' : e.to === 'graveyard' ? 'death' : 'plain';

  // where it was: the card itself, else its pile, else the stack button
  let seen = e.oldObjectId !== null ? memory.seen.get(e.oldObjectId) : undefined;
  const real = !!seen;
  if (!seen) {
    const r = e.from === 'stack' ? onScreen(stackButtonEl()) : PILES.has(e.from) ? onScreen(pileAnchor(e.owner, e.from)) : null;
    if (!r) return null;
    seen = { box: cardBox(center(r), 34), art: null, hue: e.owner, tilted: false };
  }
  const art = artAfter(view, e.newObjectId) ?? seen.art;

  // where it went: the card itself when it shows (your hand), else its pile
  let to: Box | null = null;
  if (!e.ceased) {
    const own = onScreen(objectEl(e.newObjectId));
    const pile = onScreen(pileAnchor(e.owner, e.to));
    to = own ? boxOf(own) : pile ? cardBox(center(pile), Math.min(LANDING_WIDTH, seen.box.width)) : null;
  }
  if (!to && !death) return null;
  const draw = e.reason === 'draw' && e.to === 'hand';
  if (draw && to) {
    // the flying card is drawn at its landing size and starts as small as the library chip
    const own = onScreen(objectEl(e.newObjectId));
    const width = own ? to.width : DRAW_WIDTH;
    const height = own ? to.height : DRAW_WIDTH * 1.4;
    const c = { x: seen.box.left + seen.box.width / 2, y: seen.box.top + seen.box.height / 2 };
    seen = { ...seen, box: { left: c.x - width / 2, top: c.y - height / 2, width, height } };
  }
  return {
    id,
    kind: 'move',
    hue: e.owner,
    seen: { ...seen, art },
    to,
    leave,
    burst: death || e.from === 'battlefield',
    // a card the table saw dies (or burns) where it stood before it flies
    stay: real && leave !== 'plain',
    draw,
  };
}

/**
 * A reveal's fan over the revealer's quadrant: each card rises from where it
 * is on screen (your hand, the seat's hand row, its pile), the plate sits
 * over the fan, and the whole thing gathers into the reveal archive.
 */
function revealFx(e: Extract<GameEvent, { type: 'revealed' }>, id: number, view: PlayerView): Fx | null {
  const area = visible(seatEl(e.by));
  if (!area || e.objectIds.length === 0) return null;
  const objects = visibleObjects(view);
  const ids = e.objectIds.slice(0, REVEAL_FAN);
  // the fan sits over the seat's board, clear of its hand row when the seat shows one
  const handRow = visible(document.querySelector(`.table .row--hand[data-zone-seat="${e.by}"]`));
  const below = !!handRow && handRow.top > area.top + area.height / 2;
  const top = handRow && !below ? handRow.bottom : area.top;
  const room = (handRow && below ? handRow.top : area.bottom) - top;
  // a few cards read big; a whole hand overlaps to fit 80% of the seat
  const width = Math.max(60, Math.min(112, (room * 0.62) / 1.4, (area.width * 0.8) / (1 + (ids.length - 1) * 0.55)));
  const height = width * 1.4;
  const cx = area.left + area.width / 2;
  const cy = top + room * (below ? 0.56 : 0.5);
  const gap = ids.length > 1 ? Math.min(width * 0.82, (area.width * 0.8 - width) / (ids.length - 1)) : 0;
  const bar = visible(lifeEl(e.by));
  const fallback = bar ? center(bar) : { x: cx, y: cy };
  const cards = ids.map((objectId, i): RevealCard => {
    const off = i - (ids.length - 1) / 2;
    const o = objects.get(objectId);
    const own = onScreen(objectEl(objectId));
    const pile = onScreen(pileAnchor(e.by, o?.zone ?? 'hand'));
    return {
      art: o ? (artOf(o.oracleId, o.faceIndex, o.printId) ?? null) : null,
      from: own ? boxOf(own) : cardBox(pile ? center(pile) : fallback, 34),
      slot: { left: cx + off * gap - width / 2, top: cy - height / 2 + Math.abs(off) * 5, width, height },
      tilt: ids.length > 1 ? off * (12 / (ids.length - 1)) : 0,
    };
  });
  const seen = e.objectIds.flatMap((objectId) => objects.get(objectId) ?? []);
  const toWhom =
    e.to === 'all' ? '' : tr(" a {0}", [e.to.map((s) => (s === view.viewer ? tr("você") : (view.players[s]?.name ?? tr("Assento {0}", [s])))).join(', ')]);
  const count = e.objectIds.length === 1 ? tr("1 carta") : tr("{0} cartas", [e.objectIds.length]);
  const name = revealsWholeHand(e, view)
    ? tr("a mão{0}", [toWhom])
    : seen.length === e.objectIds.length && seen.length <= 2
      ? seen.map((o) => o.name).join(' · ')
      : `${count}${toWhom}`;
  const anchor = onScreen(revealAnchor(e.by));
  return {
    id,
    kind: 'reveal',
    hue: e.by,
    seat: e.by,
    cards,
    plate: { x: cx, y: Math.max(36, cy - height / 2 - 40) },
    name,
    to: anchor ? cardBox(center(anchor), LANDING_WIDTH) : null,
  };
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
        get verb() { return tr("conjura"); },
        name: e.name,
        shots,
        small: false,
        plated: true,
      };
    }
    case 'abilityActivated':
      return abilityFx(id, e.seat, e.objectId, tr("ativa"), e.name, e.targets);
    case 'triggerPushed': {
      // the plate tells the table what this trigger is; a card firing again
      // the same turn already told it — ring and streaks are enough
      const key = triggerKey(e, view.turn.number);
      const first = !memory.triggers.has(key);
      memory.triggers.add(key);
      return abilityFx(id, e.controller, e.sourceObjectId, tr("gatilho"), e.name, e.targets, first);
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
    case 'revealed':
      return view.turn.number === 0 ? null : revealFx(e, id, view);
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
      return fx.to ? moveMarks(fx, 'full').life : T.deathLife;
    case 'pulse':
      return T.pulseLife;
    case 'reveal':
      return revealMarks(fx.cards.length, 'full').life;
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
    // a draw tells nothing the hand does not already show
    if (!fx || (fx.kind === 'move' && fx.draw && settings.effectIntensity === 'off')) return;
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
      const pile = pileAnchor(event.owner, event.to);
      const busy = [...shakes.current].some((a) => (a.effect as KeyframeEffect | null)?.target === pile);
      if (pile instanceof HTMLElement && !busy) {
        later(moveMarks(fx, settings.effectIntensity).landed, () => {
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
    // The reveal archive takes the last card with the same bump.
    if (fx.kind === 'reveal' && fx.to && settings.effectIntensity !== 'off') {
      const anchor = revealAnchor(fx.seat);
      const busy = [...shakes.current].some((a) => (a.effect as KeyframeEffect | null)?.target === anchor);
      if (anchor instanceof HTMLElement && !busy) {
        later(revealMarks(fx.cards.length, settings.effectIntensity).landed(fx.cards.length - 1), () => {
          const anim = anchor.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: 0.35 }, { transform: 'scale(1)' }], {
            duration: 300 / speed,
            easing: 'ease-out',
            composite: 'add',
          });
          shakes.current.add(anim);
          anim.onfinish = () => shakes.current.delete(anim);
        });
      }
    }
    // A drawn card in your hand waits for its flight to land before it shows.
    if (fx.kind === 'move' && fx.draw && event.type === 'cardMoved') {
      const card = objectEl(event.newObjectId);
      if (card instanceof HTMLElement) {
        const landed = moveMarks(fx, settings.effectIntensity).landed / speed;
        const anim = card.animate([{ opacity: 0 }, { opacity: 0, offset: 0.85 }, { opacity: 1 }], {
          duration: landed + T.moveFade / speed,
          easing: 'linear',
        });
        shakes.current.add(anim);
        anim.onfinish = () => shakes.current.delete(anim);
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
        ) : fx.kind === 'reveal' ? (
          <RevealFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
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
function Ring({ p, wind, life, size = 46, thin, delay = 0 }: { p: Point; wind: number; life: number; size?: number; thin?: boolean; delay?: number }) {
  return (
    <motion.div
      className={`impact-ring${thin ? ' impact-ring--thin' : ''}`}
      style={{ left: p.x, top: p.y, width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}
      initial={{ scale: 1.7, opacity: 0 }}
      animate={{ scale: [1.7, 0.55, 2.6], opacity: [0, 1, 0] }}
      transition={{ delay: delay / 1000, duration: life / 1000, times: [0, Math.min(0.9, wind / life), 1], ease: ['easeIn', 'easeOut'] }}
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

/** How each leave is lit: standing, at its brightest, and once it has died. */
const LEAVE_FILTER: Record<Leave, [string, string, string]> = {
  death: ['grayscale(0) brightness(1)', 'grayscale(1) brightness(1.7)', 'grayscale(1) brightness(0.6)'],
  exile: ['grayscale(0) brightness(1)', 'grayscale(0.5) brightness(2.4)', 'grayscale(0.9) brightness(1.9)'],
  plain: ['grayscale(0) brightness(1)', 'grayscale(0) brightness(1.1)', 'grayscale(0) brightness(1)'],
};

/** A move's beats at speed 1, in ms: dying in place, then flying, then fading into the pile (the trail lands 80ms late). */
function moveMarks(fx: Extract<Fx, { kind: 'move' }>, intensity: EffectIntensity): { stay: number; landed: number; life: number } {
  const stay = intensity === 'off' ? 0 : fx.stay ? T.moveStay : T.moveLift;
  const travel = fx.draw ? T.drawTravel : T.moveTravel;
  const landed = stay + (intensity === 'off' ? travel * 0.7 : travel);
  return { stay, landed, life: landed + T.moveFade + 80 };
}

/** Smooth start and finish, even through the middle — one curve for the whole flight. */
const FLIGHT_EASE: [number, number, number, number] = [0.35, 0, 0.25, 1];
/** The trail's two copies follow the card this far behind, in ms. */
const TRAIL_LAG = [40, 80];

type Flight = { dx: number; dy: number; lift: number; from: number; to: number; tilt: number };

/**
 * The card's place along its flight at progress `p` (0 where it stood, 1 in
 * the pile): a quadratic arc that rises `lift` over the straight line, full
 * size for most of the way and only shrinking into the chip at the end.
 */
function useFlight(p: MotionValue<number>, f: Flight) {
  const cx = f.dx / 2;
  const cy = f.dy / 2 - f.lift * 2;
  const bez = (a: number, c: number, b: number, t: number) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;
  const mid = Math.max(f.to, 0.55);
  return {
    x: useTransform(p, (t) => bez(0, cx, f.dx, t)),
    y: useTransform(p, (t) => bez(0, cy, f.dy, t)),
    scale: useTransform(p, (t) => (t < 0.7 ? f.from + (mid - f.from) * (t / 0.7) : mid + (f.to - mid) * ((t - 0.7) / 0.3))),
    rotate: useTransform(p, (t) => f.tilt * (1 - t) + Math.sin(t * Math.PI) * (f.dx > 0 ? 7 : -7)),
    opacity: useTransform(p, (t) => (t < 0.9 ? 1 : Math.max(0, (1 - t) / 0.1))),
  };
}

/** The card itself: the outer layer flies, the inner one dies in place first. */
function Ghost({ fx, box, flight, face, stay, filter, trail }: {
  fx: Extract<Fx, { kind: 'move' }>;
  box: Box;
  flight: ReturnType<typeof useFlight>;
  face: ReactNode;
  stay: number;
  filter: [string, string, string];
  /** a trail copy: this much of the card's opacity */
  trail?: number;
}) {
  const opacity = useTransform(flight.opacity, (o) => o * (trail ?? 1));
  return (
    <motion.div className="impact-flight" style={{ left: box.left, top: box.top, width: box.width, height: box.height, ...flight, opacity }}>
      <motion.div
        className={`impact-ghost impact-ghost--${fx.leave}${trail ? ' impact-ghost--trail' : ''}`}
        initial={{ filter: filter[0], scale: 1 }}
        animate={
          stay > 0 && fx.stay
            ? { filter: [filter[0], filter[1], filter[2], filter[2]], scale: [1, 1.05, 0.96, 0.96] }
            : { filter: [filter[0], filter[2]], scale: 1 }
        }
        transition={{ duration: Math.max(stay, 1) / 1000, times: stay > 0 && fx.stay ? [0, 0.18, 0.75, 1] : undefined, ease: 'easeOut' }}
      >
        {face}
      </motion.div>
    </motion.div>
  );
}

/**
 * A card goes where it went, in two beats. First it dies where it stood: a
 * dying creature flashes and greys among ashes, an exiled card burns white.
 * Only then does it fly — one arc over the table to its owner's pile, big
 * enough to follow, shrinking into the chip only at the end, which bumps as
 * it lands. A card just carried (to a hand, the library) only lifts and flies.
 */
function MoveFx({ fx, speed, intensity }: FxProps<'move'>) {
  const { box, art, tilted } = fx.seen;
  const to = fx.to!;
  const c = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const end = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const dx = end.x - c.x;
  const dy = end.y - c.y;
  const marks = moveMarks(fx, intensity);
  const stay = marks.stay / speed;
  const landed = marks.landed / speed;
  const reach = Math.hypot(dx, dy);
  const flight: Flight = {
    dx,
    dy,
    lift: fx.draw
      ? intensity === 'full' ? Math.min(70, reach * 0.15) : intensity === 'reduced' ? Math.min(30, reach * 0.06) : 0
      : intensity === 'full' ? Math.min(120, reach * 0.2) : intensity === 'reduced' ? Math.min(50, reach * 0.1) : 0,
    from: fx.draw ? Math.min(1, 34 / box.width) : fx.stay && intensity !== 'off' ? 0.96 : 1,
    to: Math.max(0.15, to.width / box.width),
    tilt: tilted ? 9 : 0,
  };
  // the card and its trail: the same path, the trail a step behind
  const p = useMotionValue(0);
  const t1 = useMotionValue(0);
  const t2 = useMotionValue(0);
  const main = useFlight(p, flight);
  const trail1 = useFlight(t1, flight);
  const trail2 = useFlight(t2, flight);
  useEffect(() => {
    const go = (v: MotionValue<number>, lag: number) =>
      animate(v, 1, { delay: (stay + lag / speed) / 1000, duration: (landed - stay) / 1000, ease: FLIGHT_EASE });
    const runs = [go(p, 0), go(t1, TRAIL_LAG[0]!), go(t2, TRAIL_LAG[1]!)];
    return () => runs.forEach((a) => a.stop());
    // one flight per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const face = fx.draw ? (
    <DrawnFace art={art} turn={art ? { at: stay + (landed - stay) * 0.3, end: stay + (landed - stay) * 0.75, life: landed } : null} />
  ) : art ? (
    <img src={art} alt="" draggable={false} />
  ) : (
    <span className="impact-ghost__back" />
  );
  const filter = LEAVE_FILTER[fx.leave];
  const trail = intensity === 'full' && fx.leave !== 'plain';
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      {trail && <Ghost fx={fx} box={box} flight={trail2} face={face} stay={stay} filter={filter} trail={0.15} />}
      {trail && <Ghost fx={fx} box={box} flight={trail1} face={face} stay={stay} filter={filter} trail={0.35} />}
      <Ghost fx={fx} box={box} flight={main} face={face} stay={stay} filter={filter} />
      {intensity !== 'off' && fx.burst && !fx.draw && <Ring p={c} wind={60 / speed} life={stay + 200 / speed} size={Math.max(box.width, box.height) * 0.9} thin />}
      {intensity === 'full' && fx.stay && (
        <Sparks p={c} delay={70 / speed} speed={speed} count={fx.leave === 'exile' ? 12 : 14} reach={box.width * 0.7} ash={fx.leave === 'death'} />
      )}
      {intensity !== 'off' && <Ring p={end} delay={landed - 90 / speed} wind={90 / speed} life={380 / speed} size={44} thin />}
    </div>
  );
}

/**
 * A drawn card: the library's back, turning over to its face mid-flight when
 * `turn` is given (your own draw); someone else's stays face down.
 */
function DrawnFace({ art, turn }: { art: string | null; turn: { at: number; end: number; life: number } | null }) {
  return (
    <motion.span
      className="impact-reveal__flip"
      style={{ transformPerspective: 600 }}
      initial={{ rotateY: 180 }}
      animate={turn ? { rotateY: [180, 180, 0, 0] } : undefined}
      transition={turn ? { duration: turn.life / 1000, times: at(turn.life, 0, turn.at, turn.end, turn.life), ease: 'easeInOut' } : undefined}
    >
      <span className="impact-reveal__face">{art && <img src={art} alt="" draggable={false} />}</span>
      <span className="impact-reveal__back" />
    </motion.span>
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

/**
 * A reveal's beats at speed 1, in ms, for `n` cards. `off` keeps only the
 * fan appearing in place, read, and fading — no rise, no flip, no flight.
 */
function revealMarks(n: number, intensity: EffectIntensity) {
  const still = intensity === 'off';
  const rise = still ? 150 : T.revealRise;
  const flipAt = (i: number) => rise + i * T.revealStagger;
  const flipEnd = (i: number) => flipAt(i) + (still ? 0 : T.revealFlip);
  const hold = flipEnd(n - 1) + T.revealHold + (still ? 400 : 0);
  const collectAt = (i: number) => hold + i * T.revealGather;
  const landed = (i: number) => collectAt(i) + (still ? 200 : T.revealCollect);
  return { rise, flipAt, flipEnd, hold, collectAt, landed, life: landed(n - 1) + 80 };
}

/** One card of the fan: rises face down, flips, holds, gathers into the archive. */
function RevealCardFx({ card, i, fx, speed, intensity }: { card: RevealCard; i: number } & FxProps<'reveal'>) {
  const m = revealMarks(fx.cards.length, intensity);
  const still = intensity === 'off';
  const { slot } = card;
  const sc = { x: slot.left + slot.width / 2, y: slot.top + slot.height / 2 };
  const fc = { x: card.from.left + card.from.width / 2, y: card.from.top + card.from.height / 2 };
  const start = still ? { x: 0, y: 0, s: 1 } : { x: fc.x - sc.x, y: fc.y - sc.y, s: Math.max(0.2, card.from.width / slot.width) };
  const to = fx.to;
  const end =
    to && !still
      ? { x: to.left + to.width / 2 - sc.x, y: to.top + to.height / 2 - sc.y, s: Math.max(0.15, to.width / slot.width) }
      : { x: 0, y: -18, s: 0.92 };
  // the gathering arc rises over the straight line, a little less when reduced
  const reach = Math.hypot(end.x, end.y);
  const lift = to && !still ? (intensity === 'full' ? Math.min(90, reach * 0.18) : Math.min(36, reach * 0.08)) : 0;
  const mid = { x: end.x / 2, y: end.y / 2 - lift, s: (1 + end.s) / 2 };
  const t = (ms: number) => Math.min(1, Math.max(0, ms / m.life));
  const life = m.life / speed / 1000;
  const seen = !!card.art;
  const flips = seen && !still;
  return (
    <motion.div
      className="impact-reveal"
      style={{ left: slot.left, top: slot.top, width: slot.width, height: slot.height, zIndex: 10 + i }}
      initial={{ x: start.x, y: start.y, scale: start.s, rotate: 0, opacity: 0 }}
      animate={{
        x: [start.x, 0, 0, mid.x, end.x],
        y: [start.y, 0, 0, mid.y, end.y],
        scale: [start.s, 1, 1, mid.s, end.s],
        rotate: [0, card.tilt, card.tilt, card.tilt / 2, 0],
        opacity: [0, 1, 1, 1, 0],
      }}
      transition={{
        duration: life,
        times: [0, t(m.rise), t(m.collectAt(i)), t((m.collectAt(i) + m.landed(i)) / 2), t(m.landed(i))],
        ease: [FLIGHT_EASE, 'linear', 'easeIn', 'easeOut'],
        opacity: { duration: life, times: [0, t(m.rise * 0.4), t(m.collectAt(i)), t(m.landed(i) - 90), t(m.landed(i))] },
      }}
    >
      <motion.div
        className="impact-reveal__flip"
        initial={{ rotateY: seen && still ? 0 : 180 }}
        animate={flips ? { rotateY: [180, 180, 0, 0] } : undefined}
        transition={flips ? { duration: life, times: [0, t(m.flipAt(i)), t(m.flipEnd(i)), 1], ease: 'easeInOut' } : undefined}
      >
        <span className="impact-reveal__face">
          {card.art && <img src={card.art} alt="" draggable={false} />}
          {flips && intensity === 'full' && (
            <motion.span
              className="impact-reveal__shine"
              initial={{ x: '-130%' }}
              animate={{ x: ['-130%', '-130%', '130%'] }}
              transition={{
                duration: (m.flipEnd(i) + 420) / speed / 1000,
                times: [0, m.flipEnd(i) / (m.flipEnd(i) + 420), 1],
                ease: 'easeOut',
              }}
            />
          )}
        </span>
        <span className="impact-reveal__back" />
      </motion.div>
    </motion.div>
  );
}

/**
 * Cards shown to the table: a fan over the revealer's quadrant under a
 * "revela" plate, flipping face up one after another, then gathered into the
 * reveal archive in the sidebar (or fading where they stood when it is out of
 * sight). The fan rings as it forms and sparks as the first card turns.
 */
function RevealFx({ fx, speed, intensity }: FxProps<'reveal'>) {
  const m = revealMarks(fx.cards.length, intensity);
  const hold = m.hold / speed;
  const rise = m.rise / speed;
  const first = fx.cards[0]!.slot;
  const last = fx.cards[fx.cards.length - 1]!.slot;
  const span = last.left + last.width - first.left;
  const fan = { x: first.left + span / 2, y: first.top + first.height / 2 };
  const travel = intensity === 'full' ? 18 : 8;
  const plateLife = hold + 240 / speed;
  return (
    <div className="impact-fx" data-hue={fx.hue}>
      {intensity !== 'off' && <Ring p={fan} wind={rise} life={rise + 520 / speed} size={Math.min(240, span) * 0.9} thin />}
      {intensity === 'full' && <Sparks p={fan} delay={(m.flipEnd(0) - 60) / speed} speed={speed} count={12} reach={first.width * 1.1} />}
      {fx.cards.map((card, i) => (
        <RevealCardFx key={i} card={card} i={i} fx={fx} speed={speed} intensity={intensity} />
      ))}
      <motion.div
        className="impact-plate impact-plate--small impact-plate--reveal"
        style={{ left: fx.plate.x, top: fx.plate.y }}
        initial={{ opacity: 0, scale: 0.86, y: travel }}
        animate={{ opacity: [0, 0, 1, 1, 0], scale: [0.86, 0.86, 1.08, 1, 0.98], y: [travel, travel, -3, 0, -travel / 2] }}
        transition={{ duration: plateLife / 1000, times: at(plateLife, 0, rise * 0.5, rise + 90 / speed, hold, plateLife), ease: 'easeOut' }}
      >
        <span className="impact-plate__verb">{tr("revela")}</span>
        <span className="impact-plate__name">{fx.name}</span>
      </motion.div>
    </div>
  );
}
