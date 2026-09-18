/**
 * London mulligan (CR 103.4 / 103.5): draw a hand, keep it or shuffle it back
 * and draw a fresh one; once you keep, put one card on the bottom of your
 * library per mulligan you took. Every alive seat decides at the same time
 * (ADR-051, supersedes ADR-013's one-seat-at-a-time order) — hidden
 * information already keeps one seat's decision from depending on another's,
 * so each gets its own request in `GameState.open` instead of waiting its turn.
 *
 * `startPregame` (pregame.ts) calls `beginMulligans` once who goes first is
 * settled; `beginTurn` only runs once every seat has kept a hand (`mulligan`
 * goes back to null).
 */
import type { GameState } from './state';
import type { DecisionRequest } from './decisions';
import type { ObjectId, Seat } from './ids';
import { aliveSeats, drawCards, mintDecisionIds, moveCard, roundLeader, setOpen, type Ctx } from './ctx';
import { shuffleInPlace } from './rng';
import { getRuleset } from './rules/format';
import { beginTurn } from './turn';

export function beginMulligans(ctx: Ctx): void {
  ctx.set((d) => {
    d.mulligan = { kept: [] };
  });
  const seats = aliveSeats(ctx.state);
  for (const seat of seats) drawCards(ctx, seat, ctx.state.handSize);
  openMulliganRequests(ctx, seats);
}

function canMulliganAgain(state: GameState, mulligans: number): boolean {
  // Free redraws do not add to the eventual bottom count. Once that count
  // reaches handSize, one more redraw would require bottoming too many cards.
  return mulligans < state.handSize + getRuleset(state.format).freeMulligans;
}

function bottomCount(state: GameState, mulligans: number): number {
  return Math.max(0, mulligans - getRuleset(state.format).freeMulligans);
}

function mulliganRequest(ctx: Ctx, id: number, seat: Seat): DecisionRequest {
  const mulligans = ctx.state.players[seat]!.mulligans;
  return { id, seat, kind: 'mulligan', mulligans, canMulligan: canMulliganAgain(ctx.state, mulligans) };
}

function openMulliganRequests(ctx: Ctx, seats: Seat[]): void {
  const ids = mintDecisionIds(ctx, seats.length);
  const fresh = seats.map((seat, i) => mulliganRequest(ctx, ids[i]!, seat));
  setOpen(ctx, [...ctx.state.open.filter((r) => !seats.includes(r.seat)), ...fresh]);
}

function replaceOpenFor(ctx: Ctx, seat: Seat, request: DecisionRequest): void {
  setOpen(ctx, [...ctx.state.open.filter((r) => r.seat !== seat), request]);
}

export function decideMulligan(ctx: Ctx, seat: Seat, keep: boolean): void {
  if (!keep) {
    const taken = ctx.state.players[seat]!.mulligans;
    if (!canMulliganAgain(ctx.state, taken)) {
      throw new Error(`cannot mulligan more than ${ctx.state.handSize + getRuleset(ctx.state.format).freeMulligans} time(s)`);
    }
    const hand = [...ctx.state.zones[seat]!.hand];
    for (const id of hand) moveCard(ctx, id, 'library', 'mulligan');
    ctx.set((d) => {
      shuffleInPlace(d.rng, d.zones[seat]!.library);
      d.players[seat]!.mulligans++;
    });
    ctx.emit({ type: 'mulliganDecided', seat, keep: false, mulligans: ctx.state.players[seat]!.mulligans });
    drawCards(ctx, seat, ctx.state.handSize);
    replaceOpenFor(ctx, seat, mulliganRequest(ctx, mintDecisionIds(ctx, 1)[0]!, seat));
    return;
  }

  const mulligans = ctx.state.players[seat]!.mulligans;
  ctx.emit({ type: 'mulliganDecided', seat, keep: true, mulligans });
  const count = bottomCount(ctx.state, mulligans);
  if (count > 0) {
    const candidates = [...ctx.state.zones[seat]!.hand];
    // Once the required bottom count covers the hand, the only legal set is
    // the whole hand — skip the prompt (CR still allows any order; we keep
    // current hand order). The UI never offered intentional ordering for
    // multi-card bottom anyway.
    if (count >= candidates.length) {
      chooseBottom(ctx, seat, candidates);
      return;
    }
    replaceOpenFor(ctx, seat, { id: mintDecisionIds(ctx, 1)[0]!, seat, kind: 'bottom', count, candidates });
    return;
  }
  finishSeat(ctx, seat);
}

export function chooseBottom(ctx: Ctx, seat: Seat, objectIds: ObjectId[]): void {
  const hand = ctx.state.zones[seat]!.hand;
  const expected = bottomCount(ctx.state, ctx.state.players[seat]!.mulligans);
  if (objectIds.length !== expected) throw new Error(`must put exactly ${expected} card(s) on the bottom`);
  if (new Set(objectIds).size !== objectIds.length) throw new Error('cannot bottom the same card twice');
  for (const id of objectIds) if (!hand.includes(id)) throw new Error(`card ${id} is not in hand`);

  for (const id of objectIds) moveCard(ctx, id, 'library', 'mulligan', { position: 'bottom' });
  ctx.emit({ type: 'cardsBottomed', seat, objectIds });
  finishSeat(ctx, seat);
}

/** Seat kept its hand (and bottomed, if it mulliganed) — done with the pregame; ends it once everyone alive is. */
function finishSeat(ctx: Ctx, seat: Seat): void {
  const remaining = ctx.state.open.filter((r) => r.seat !== seat);
  const kept = [...ctx.state.mulligan!.kept, seat];
  ctx.set((d) => {
    d.mulligan!.kept = kept;
  });
  setOpen(ctx, remaining);
  if (aliveSeats(ctx.state).every((s) => kept.includes(s))) {
    ctx.set((d) => {
      d.mulligan = null;
    });
    beginTurn(ctx, roundLeader(ctx.state));
  }
}

/** A seat left mid-mulligan (concede): drop its request and finish the phase if everyone left already kept. */
export function reconcileMulligan(ctx: Ctx): void {
  if (!ctx.state.mulligan) return;
  const alive = aliveSeats(ctx.state);
  const kept = ctx.state.open.filter((r) => alive.includes(r.seat));
  if (kept.length !== ctx.state.open.length) setOpen(ctx, kept);
  if (alive.every((s) => ctx.state.mulligan!.kept.includes(s))) {
    ctx.set((d) => {
      d.mulligan = null;
    });
    beginTurn(ctx, roundLeader(ctx.state));
  }
}

/**
 * ADR-051 migration follow-up (see `migrateState`, state.ts): an old
 * sequential-mulligan snapshot may have alive seats after the one that was
 * deciding that were never dealt a hand at all. Deal them now and open their
 * requests, so the simultaneous model's invariant — every alive seat not in
 * `kept` has exactly one entry in `open` — holds before anything else runs.
 * A no-op once that's already true.
 */
export function completeMigratedMulligan(ctx: Ctx): void {
  if (!ctx.state.mulligan) return;
  const { kept } = ctx.state.mulligan;
  const openSeats = new Set(ctx.state.open.map((r) => r.seat));
  const missing = aliveSeats(ctx.state).filter((s) => !kept.includes(s) && !openSeats.has(s));
  if (missing.length === 0) return;
  for (const seat of missing) drawCards(ctx, seat, ctx.state.handSize);
  openMulliganRequests(ctx, missing);
}
