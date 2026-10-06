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
 * Settings: every timing divides by `animationSpeed`. `reduced` keeps the
 * same moments with shorter travel, no shake and no sparks; `off` keeps only
 * what carries information (the number, the spell name, who hits whom).
 */
import { motion } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameEvent, ObjectId, PlayerView, Seat, Target } from '@mtg-runner/engine';
import { arrowShot, type Point } from './blockAssign';
import { getSettings, subscribeSettings, type EffectIntensity } from '../game/settings';

type Shot = { from: Point; to: Point };

type Fx =
  | { id: number; kind: 'cast'; hue: number; origin: Point; plate: Point; name: string; shots: Shot[] }
  | { id: number; kind: 'hit'; hue: number; from: Point | null; to: Point; label: Point; text: string; tone: 'hurt' | 'heal'; big: boolean }
  | { id: number; kind: 'charge'; hue: number; shots: Shot[] };

/** Base timings at speed 1, in ms. Contact always lands inside the queue's hold. */
const T = {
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

function lifeEl(seat: Seat): Element | null {
  return document.querySelector(`.table .playerbar[data-seat="${seat}"] .playerbar__life`);
}

function seatEl(seat: Seat): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.table .playerbar[data-seat="${seat}"]`)?.closest<HTMLElement>('.seat') ?? null;
}

function hueOf(el: Element | null, fallback: number): number {
  const h = el?.closest('[data-hue]')?.getAttribute('data-hue');
  return h != null ? Number(h) : fallback;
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

/** Read the DOM for one event; null when nothing on screen to hit. */
function impactFor(e: GameEvent, id: number, active: Seat): Fx | null {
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
        name: e.name,
        shots,
      };
    }
    case 'damageDealt': {
      const to = targetPoint(e.target);
      if (!to) return null;
      const src = objectEl(e.source);
      const fromRect = visible(src);
      const life = e.target.kind === 'player' ? visible(lifeEl(e.target.seat)) : null;
      return {
        id,
        kind: 'hit',
        hue: hueOf(src, active),
        from: fromRect ? center(fromRect) : null,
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
  return fx.kind === 'cast' ? T.castLife : fx.kind === 'hit' ? T.hitLife : T.chargeLife;
}

export function ImpactLayer({ event, epoch, view }: { event: GameEvent | null; epoch: number; view: PlayerView }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [fxs, setFxs] = useState<Fx[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const shakes = useRef(new Set<Animation>());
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
    },
    [],
  );

  useEffect(() => {
    if (!event) return;
    const fx = impactFor(event, nextId.current++, active);
    if (!fx) return;
    const speed = settings.animationSpeed;
    setFxs((list) => [...list.slice(-11), fx]);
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
      if (seat) {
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
        ) : (
          <ChargeFx key={fx.id} fx={fx} speed={speed} intensity={intensity} />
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
function Sparks({ p, delay, speed, count = 9, reach = 46 }: { p: Point; delay: number; speed: number; count?: number; reach?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 2) * 0.3;
        const r = reach * (0.7 + ((i * 37) % 10) / 20);
        return (
          <motion.span
            key={i}
            className="impact-spark"
            style={{ left: p.x, top: p.y }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 1 }}
            animate={{ x: Math.cos(a) * r, y: Math.sin(a) * r, opacity: [0, 1, 0], scale: [1, 1, 0.3] }}
            transition={{ delay: delay / 1000, duration: 0.42 / speed, ease: 'easeOut' }}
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
            <Streak key={i} shot={s} delay={wind} draw={draw} life={life} fade={life - wind - draw} width={4} />
          ))}
        </svg>
      )}
      {intensity !== 'off' && <Ring p={fx.origin} wind={wind} life={wind + 420 / speed} size={58} />}
      {intensity !== 'off' && fx.shots.map((s, i) => <Ring key={i} p={s.to} wind={wind + draw} life={wind + draw + 360 / speed} size={40} thin />)}
      {intensity === 'full' && <Sparks p={fx.origin} delay={wind} speed={speed} count={10} />}
      <motion.div
        className="impact-plate"
        style={{ left: fx.plate.x, top: fx.plate.y }}
        initial={{ opacity: 0, scale: 0.86, y: travel }}
        animate={{ opacity: [0, 0, 1, 1, 0], scale: [0.86, 0.86, 1.1, 1, 0.98], y: [travel, travel, -4, 0, -travel / 2] }}
        transition={{ duration: life / 1000, times: at(life, 0, wind * 0.5, wind + 90 / speed, wind + 220 / speed, life), ease: 'easeOut' }}
      >
        <span className="impact-plate__verb">conjura</span>
        <span className="impact-plate__name">{fx.name}</span>
      </motion.div>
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
