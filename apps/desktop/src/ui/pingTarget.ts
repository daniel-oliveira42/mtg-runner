/**
 * What a middle click points at (usePing.ts). Split in two so the rule is
 * testable without a DOM: `pingHitOf` reads the data attributes the board
 * already renders, `pingTargetFor` decides against the view.
 *
 * A card off the battlefield and the stack goes out with its pile as `owner`:
 * the others may not have it on screen (a hand they only count, a graveyard
 * overlay they did not open), so that is where their ring lands instead. Its
 * objectId is no secret — project() already ships hidden cards with it.
 */
import type { ObjectId, PlayerView, Seat } from '@mtg-runner/engine';
import type { PingTarget, PingZone } from '../game/protocol';

const PING_ZONES: ReadonlySet<string> = new Set<PingZone>(['hand', 'library', 'graveyard', 'exile', 'command']);

/** The closest game things under the pointer, innermost first. */
export interface PingHit {
  objectId?: ObjectId;
  zone?: { seat: Seat; zone: string };
  seat?: Seat;
}

export function pingHitOf(el: Element): PingHit | null {
  if (el.closest('[data-no-gesture], [data-reference-card]')) return null;
  const hit: PingHit = {};
  const obj = el.closest<HTMLElement>('[data-object-id]');
  if (obj) hit.objectId = Number(obj.dataset.objectId);
  const zone = el.closest<HTMLElement>('[data-zone][data-zone-seat]');
  if (zone) hit.zone = { seat: Number(zone.dataset.zoneSeat), zone: zone.dataset.zone ?? '' };
  const seat = el.closest<HTMLElement>('.playerbar[data-seat]');
  if (seat) hit.seat = Number(seat.dataset.seat);
  return hit.objectId === undefined && !hit.zone && hit.seat === undefined ? null : hit;
}

/** Where an object stands in this view, for the receiver's fallback. */
function placeOf(view: PlayerView, id: ObjectId): { public: true } | { seat: Seat; zone: PingZone } | null {
  if (view.battlefield.some((o) => o.objectId === id)) return { public: true };
  if (view.stack.some((s) => s.objectId === id || s.spell?.objectId === id)) return { public: true };
  for (const [seat, z] of view.zones.entries()) {
    const has = (list: readonly { objectId?: ObjectId }[]) => list.some((o) => o.objectId === id);
    if (has(z.hand)) return { seat, zone: 'hand' };
    if (z.libraryRevealed.some((r) => r.card.objectId === id)) return { seat, zone: 'library' };
    if (has(z.graveyard)) return { seat, zone: 'graveyard' };
    if (has(z.exile)) return { seat, zone: 'exile' };
    if (has(z.command)) return { seat, zone: 'command' };
  }
  return null;
}

export function pingTargetFor(hit: PingHit, view: PlayerView): PingTarget | null {
  const seats = view.players.length;
  const valid = (s: number) => Number.isInteger(s) && s >= 0 && s < seats;
  if (hit.objectId !== undefined && Number.isInteger(hit.objectId)) {
    const place = placeOf(view, hit.objectId);
    if (place && 'public' in place) return { kind: 'object', objectId: hit.objectId };
    if (place) return { kind: 'object', objectId: hit.objectId, owner: { seat: place.seat, zone: place.zone } };
  }
  if (hit.zone && valid(hit.zone.seat) && PING_ZONES.has(hit.zone.zone)) {
    return { kind: 'zone', seat: hit.zone.seat, zone: hit.zone.zone as PingZone };
  }
  if (hit.seat !== undefined && valid(hit.seat)) return { kind: 'player', seat: hit.seat };
  return null;
}
