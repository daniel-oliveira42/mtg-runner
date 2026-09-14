/**
 * London mulligan (CR 103.4 / 103.5): draw a hand, keep it or shuffle it back
 * and draw a fresh one; once you keep, put one card on the bottom of your
 * library per mulligan you took. You may mulligan at most `handSize` times —
 * one more would ask you to bottom more cards than you hold. Sequential per
 * seat, not simultaneous — a fine M0 simplification, since hidden information
 * already keeps one seat's decision from depending on another's.
 *
 * `createGame` starts this instead of drawing hands directly; `beginTurn` only
 * runs once every seat has kept a hand (`state.mulligan` goes back to null).
 */
import type { GameState } from './state';
import type { ObjectId, Seat } from './ids';
import { drawCards, moveCard, type Ctx } from './ctx';
import { shuffleInPlace } from './rng';
import { beginTurn } from './turn';

export function beginMulligans(ctx: Ctx): void {
  ctx.set((d) => {
    d.mulligan = { seat: 0, phase: 'decide' };
  });
  dealMulliganHand(ctx, 0);
}

function canMulliganAgain(state: GameState, mulligans: number): boolean {
  // After `handSize` mulligans, keeping bottoms the whole hand; one more would
  // require bottoming handSize+1 cards from a handSize-card hand.
  return mulligans < state.handSize;
}

function dealMulliganHand(ctx: Ctx, seat: Seat): void {
  drawCards(ctx, seat, ctx.state.handSize);
  const mulligans = ctx.state.players[seat]!.mulligans;
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'mulligan',
      mulligans,
      canMulligan: canMulliganAgain(d, mulligans),
    };
  });
}

export function decideMulligan(ctx: Ctx, seat: Seat, keep: boolean): void {
  if (!keep) {
    const taken = ctx.state.players[seat]!.mulligans;
    if (!canMulliganAgain(ctx.state, taken)) {
      throw new Error(`cannot mulligan more than ${ctx.state.handSize} time(s)`);
    }
    const hand = [...ctx.state.zones[seat]!.hand];
    for (const id of hand) moveCard(ctx, id, 'library', 'mulligan');
    ctx.set((d) => {
      shuffleInPlace(d.rng, d.zones[seat]!.library);
      d.players[seat]!.mulligans++;
    });
    ctx.emit({ type: 'mulliganDecided', seat, keep: false, mulligans: ctx.state.players[seat]!.mulligans }, (d) => {
      d.pending = null;
    });
    dealMulliganHand(ctx, seat);
    return;
  }

  const mulligans = ctx.state.players[seat]!.mulligans;
  ctx.emit({ type: 'mulliganDecided', seat, keep: true, mulligans }, (d) => {
    d.pending = null;
  });
  if (mulligans > 0) {
    const candidates = [...ctx.state.zones[seat]!.hand];
    // After handSize mulligans the only legal set is the whole hand — skip the
    // prompt (CR still allows any order; we keep current hand order). The UI
    // never offered intentional ordering for multi-card bottom anyway.
    if (mulligans >= candidates.length) {
      chooseBottom(ctx, seat, candidates);
      return;
    }
    ctx.set((d) => {
      d.mulligan = { seat, phase: 'bottom' };
      d.pending = { id: d.counters.decision++, seat, kind: 'bottom', count: mulligans, candidates };
    });
    return;
  }
  advanceMulligan(ctx, seat);
}

export function chooseBottom(ctx: Ctx, seat: Seat, objectIds: ObjectId[]): void {
  const hand = ctx.state.zones[seat]!.hand;
  const expected = ctx.state.players[seat]!.mulligans;
  if (objectIds.length !== expected) throw new Error(`must put exactly ${expected} card(s) on the bottom`);
  if (new Set(objectIds).size !== objectIds.length) throw new Error('cannot bottom the same card twice');
  for (const id of objectIds) if (!hand.includes(id)) throw new Error(`card ${id} is not in hand`);

  for (const id of objectIds) moveCard(ctx, id, 'library', 'mulligan', { position: 'bottom' });
  ctx.emit({ type: 'cardsBottomed', seat, objectIds }, (d) => {
    d.pending = null;
  });
  advanceMulligan(ctx, seat);
}

function nextMulliganSeat(state: GameState, after: Seat): Seat | null {
  for (let s = after + 1; s < state.players.length; s++) if (!state.players[s]!.lost) return s;
  return null;
}

function advanceMulligan(ctx: Ctx, seat: Seat): void {
  const next = nextMulliganSeat(ctx.state, seat);
  if (next === null) {
    ctx.set((d) => {
      d.mulligan = null;
    });
    beginTurn(ctx, ctx.state.turn.startingPlayer);
    return;
  }
  ctx.set((d) => {
    d.mulligan = { seat: next, phase: 'decide' };
  });
  dealMulliganHand(ctx, next);
}

/**
 * Called by reissuePending after a manual action or a concede: nothing about a
 * mulligan or bottom decision goes stale from those, except when the pending
 * seat itself just conceded — then their step is skipped entirely.
 */
export function reissueMulligan(ctx: Ctx, seat: Seat): void {
  if (ctx.state.players[seat]!.lost) {
    advanceMulligan(ctx, seat);
    return;
  }
  const mulligans = ctx.state.players[seat]!.mulligans;
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'mulligan',
      mulligans,
      canMulligan: canMulliganAgain(d, mulligans),
    };
  });
}

export function reissueBottom(ctx: Ctx, seat: Seat): void {
  if (ctx.state.players[seat]!.lost) {
    advanceMulligan(ctx, seat);
    return;
  }
  const count = ctx.state.players[seat]!.mulligans;
  const candidates = [...ctx.state.zones[seat]!.hand];
  ctx.set((d) => {
    d.pending = { id: d.counters.decision++, seat, kind: 'bottom', count, candidates };
  });
}
