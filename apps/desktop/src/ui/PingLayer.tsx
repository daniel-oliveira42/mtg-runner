/**
 * Pings on the table (usePing.ts → host → everyone): a frame in the pinger's
 * hue around what was pointed at, waves rippling out of it, a plate naming who
 * points at what, and an arrow from the pinger's bar. Same overlay idea as
 * ImpactLayer.tsx — positioned from the DOM the board already rendered, never
 * in the way of the pointer.
 *
 * Every client lays the seats out around itself, so the target is a game
 * thing and each client finds it on its own screen. Not there (a hand this
 * viewer only counts, a pile overlay it did not open) → the `owner` pile,
 * then that seat's bar; nothing at all → the plate alone, at the top.
 *
 * Positions follow the board while a ping lives (requestAnimationFrame): a
 * card can still be landing, a drawer can still be sliding. Real time, not
 * game time — `animationSpeed` does not touch it. `effectIntensity` does:
 * `reduced` is one wave, `off` keeps only the frame and the plate.
 */
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import type { PingTarget, PingZone } from '../game/protocol';
import { PING_LIFE_MS, type PingFx } from '../game/useTable';
import { getSettings, subscribeSettings } from '../game/settings';
import { arrowShot, edgeToward, type Point } from './blockAssign';
import { center, objectEl, onScreen, pileAnchor } from './ImpactLayer';

const ZONE_LABEL: Record<PingZone, string> = {
  hand: 'Mão',
  library: 'Grimório',
  graveyard: 'Cemitério',
  exile: 'Exílio',
  command: 'Zona de comando',
};

/** Breathing room between the frame and what it frames. */
const PAD = 6;

type Rect = { left: number; top: number; width: number; height: number };

interface Placed {
  ping: PingFx;
  box: Rect | null;
  arrow: { d: string; head: string } | null;
}

function seatName(view: PlayerView, seat: Seat, you: Seat): string {
  return seat === you ? 'você' : (view.players[seat]?.name ?? `assento ${seat + 1}`);
}

function findObject(view: PlayerView, id: number): ObjectView | null {
  const onBoard = view.battlefield.find((o) => o.objectId === id);
  if (onBoard) return onBoard;
  const onStack = view.stack.find((s) => s.objectId === id || s.spell?.objectId === id);
  if (onStack?.spell) return onStack.spell;
  for (const z of view.zones) {
    for (const o of [...z.hand, ...z.graveyard, ...z.exile, ...z.command, ...z.libraryRevealed.map((r) => r.card)]) {
      if (o.objectId === id && !('hidden' in o)) return o as ObjectView;
    }
  }
  return null;
}

/** Your own pile, with the possessive agreeing with it. */
const YOUR_ZONE: Record<PingZone, string> = {
  hand: 'sua mão',
  library: 'seu grimório',
  graveyard: 'seu cemitério',
  exile: 'seu exílio',
  command: 'sua zona de comando',
};

function pileName(view: PlayerView, seat: Seat, zone: PingZone, you: Seat): string {
  return seat === you ? YOUR_ZONE[zone] : `${ZONE_LABEL[zone]} de ${seatName(view, seat, you)}`;
}

/** What the plate says is being pointed at. */
export function pingSubject(view: PlayerView, target: PingTarget, you: Seat): string {
  if (target.kind === 'player') return seatName(view, target.seat, you);
  if (target.kind === 'zone') return pileName(view, target.seat, target.zone, you);
  const obj = findObject(view, target.objectId);
  if (obj) return obj.name;
  if (target.owner) return `uma carta — ${pileName(view, target.owner.seat, target.owner.zone, you)}`;
  return 'uma carta';
}

/** The plate is centred on its target but never past the window's edge (max-width 320px in styles.css). */
function plateX(x: number): number {
  const half = Math.min(160, window.innerWidth * 0.4) + 8;
  return Math.min(Math.max(x, half), window.innerWidth - half);
}

function barEl(seat: Seat): Element | null {
  const el = document.querySelector(`.table .playerbar[data-seat="${seat}"]`);
  return onScreen(el) ? el : null;
}

function anchorOf(target: PingTarget): Element | null {
  if (target.kind === 'player') return barEl(target.seat);
  if (target.kind === 'zone') return pileAnchor(target.seat, target.zone) ?? barEl(target.seat);
  const el = objectEl(target.objectId);
  if (el && onScreen(el)) return el;
  if (target.owner) return pileAnchor(target.owner.seat, target.owner.zone) ?? barEl(target.owner.seat);
  return null;
}

function place(ping: PingFx): Placed {
  const anchor = anchorOf(ping.target);
  const r = onScreen(anchor);
  if (!anchor || !r) return { ping, box: null, arrow: null };
  const box = { left: r.left - PAD, top: r.top - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
  const bar = barEl(ping.by);
  const from = bar ? onScreen(bar) : null;
  // pointing at your own bar (or from inside the frame): the frame says it all
  if (!bar || !from || bar === anchor || anchor.contains(bar) || bar.contains(anchor)) return { ping, box, arrow: null };
  const start: Point = center(from);
  const tip = edgeToward({ left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height }, start);
  if (Math.hypot(tip.x - start.x, tip.y - start.y) < 60) return { ping, box, arrow: null };
  const fromEdge = edgeToward({ left: from.left, top: from.top, right: from.right, bottom: from.bottom }, tip);
  return { ping, box, arrow: arrowShot(fromEdge, tip, 14) };
}

function same(a: Placed[], b: Placed[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((p, i) => {
    const q = b[i]!;
    if (p.ping.id !== q.ping.id || p.arrow?.d !== q.arrow?.d) return false;
    if (!p.box || !q.box) return p.box === q.box;
    return p.box.left === q.box.left && p.box.top === q.box.top && p.box.width === q.box.width && p.box.height === q.box.height;
  });
}

export function PingLayer({ pings, view, youSeat }: { pings: readonly PingFx[]; view: PlayerView; youSeat: Seat }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [placed, setPlaced] = useState<Placed[]>([]);

  useEffect(() => {
    if (pings.length === 0) {
      setPlaced([]);
      return;
    }
    let raf = 0;
    const tick = () => {
      const next = pings.map(place);
      setPlaced((cur) => (same(cur, next) ? cur : next));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [pings]);

  if (placed.length === 0) return null;
  const level = settings.effectIntensity;
  const waves = level === 'full' ? 3 : level === 'reduced' ? 1 : 0;
  const unplaced = placed.filter((p) => !p.box);

  return (
    <div className="ping-layer" data-fx={level} aria-live="polite" style={{ '--ping-life': `${PING_LIFE_MS}ms` } as CSSProperties}>
      {placed.map(({ ping, box, arrow }) => {
        const who = ping.by === youSeat ? 'Você' : (view.players[ping.by]?.name ?? `Assento ${ping.by + 1}`);
        const subject = pingSubject(view, ping.target, youSeat);
        if (!box) return null;
        const size = Math.max(box.width, box.height);
        const plateBelow = box.top < 44;
        return (
          <div key={ping.id} className="ping" data-hue={ping.by}>
            {arrow && level !== 'off' && (
              <svg className="ping-arrow" aria-hidden="true">
                <path className="ping-arrow__glow" d={arrow.d} />
                <path className="ping-arrow__core" d={arrow.d} pathLength={1} />
                <polygon className="ping-arrow__head" points={arrow.head} />
              </svg>
            )}
            {Array.from({ length: waves }, (_, i) => (
              <span
                key={i}
                className="ping-wave"
                style={{
                  left: box.left + box.width / 2 - size / 2,
                  top: box.top + box.height / 2 - size / 2,
                  width: size,
                  height: size,
                  animationDelay: `${i * 320}ms`,
                }}
              />
            ))}
            <span className="ping-frame" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
            <span
              className={`ping-plate${plateBelow ? ' ping-plate--below' : ''}`}
              role="status"
              style={{ left: plateX(box.left + box.width / 2), top: plateBelow ? box.top + box.height + 8 : box.top - 8 }}
            >
              <b>{who}</b> {ping.by === youSeat ? 'apontou' : 'aponta'} <span className="ping-plate__subject">{subject}</span>
            </span>
          </div>
        );
      })}
      {unplaced.length > 0 && (
        <div className="ping-strip">
          {unplaced.map(({ ping }) => (
            <span key={ping.id} className="ping ping-plate ping-plate--strip" data-hue={ping.by} role="status">
              <b>{ping.by === youSeat ? 'Você' : (view.players[ping.by]?.name ?? `Assento ${ping.by + 1}`)}</b>{' '}
              {ping.by === youSeat ? 'apontou' : 'aponta'} <span className="ping-plate__subject">{pingSubject(view, ping.target, youSeat)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
