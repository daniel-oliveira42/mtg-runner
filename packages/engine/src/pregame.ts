/**
 * ADR-051: who goes first. `createGame` calls `startPregame` once, right after
 * `gameStarted`, instead of jumping straight to `beginMulligans` — a fixed
 * seat (or no rule at all, the historic default) skips this file entirely and
 * behaves exactly as before, no new event, no RNG spent.
 *
 * A d20 roll opens one `startingRoll` request per seat still in the running,
 * all at once, in `GameState.open`; `tryResolveRound` is the only place a
 * round is judged, called both right after a roll and after a concede
 * (`reconcileRoll`) so the two paths can't disagree about when a round is
 * done. Contenders that never come back (concede) simply drop out — the
 * round resolves without them.
 */
import { aliveSeats, mintDecisionIds, setOpen, type Ctx } from './ctx';
import { nextInt } from './rng';
import type { DecisionRequest } from './decisions';
import type { Seat } from './ids';
import type { StartingPlayerRule } from './state';
import { beginMulligans } from './mulligan';

export function startPregame(ctx: Ctx, rule: Seat | StartingPlayerRule | undefined): void {
  if (rule === 'random') {
    let chosen: Seat = 0;
    ctx.set((d) => {
      chosen = nextInt(d.rng, d.players.length);
    });
    ctx.emit({ type: 'startingPlayerChosen', seat: chosen, rule: 'random' }, (d) => {
      d.turn.active = chosen;
      d.turn.startingPlayer = chosen;
      d.firstPlayer = { rule: 'random', round: 1, contenders: aliveSeats(d), rolls: [], chosen };
    });
    beginMulligans(ctx);
    return;
  }
  if (rule === 'd20') {
    const contenders = aliveSeats(ctx.state);
    ctx.set((d) => {
      d.firstPlayer = { rule: 'd20', round: 1, contenders, rolls: [], chosen: null };
    });
    openRollRequests(ctx, contenders, 1);
    return;
  }
  // a fixed seat, or no rule at all — today's behavior: no roll, no event.
  beginMulligans(ctx);
}

function openRollRequests(ctx: Ctx, seats: Seat[], round: number): void {
  const ids = mintDecisionIds(ctx, seats.length);
  const fresh: DecisionRequest[] = seats.map((seat, i) => ({ id: ids[i]!, seat, kind: 'startingRoll' as const, round, sides: 20 }));
  setOpen(ctx, [...ctx.state.open.filter((r) => !seats.includes(r.seat)), ...fresh]);
}

export function decideStartingRoll(ctx: Ctx, seat: Seat): void {
  let result = 0;
  ctx.set((d) => {
    result = 1 + nextInt(d.rng, 20);
  });
  const round = ctx.state.firstPlayer!.round;
  ctx.emit({ type: 'startingRollMade', seat, round, result }, (d) => {
    d.firstPlayer!.rolls.push({ seat, round, result });
  });
  setOpen(ctx, ctx.state.open.filter((r) => r.seat !== seat));
  tryResolveRound(ctx);
}

/** A seat left mid-roll (concede): drop it and see whether the round can resolve without it. */
export function reconcileRoll(ctx: Ctx): void {
  const fp = ctx.state.firstPlayer;
  if (!fp || fp.chosen !== null) return;
  const alive = aliveSeats(ctx.state);
  const kept = ctx.state.open.filter((r) => alive.includes(r.seat));
  if (kept.length !== ctx.state.open.length) setOpen(ctx, kept);
  tryResolveRound(ctx);
}

function tryResolveRound(ctx: Ctx): void {
  const fp = ctx.state.firstPlayer;
  if (!fp || fp.chosen !== null) return;
  const contenders = fp.contenders.filter((s) => !ctx.state.players[s]!.lost);
  if (contenders.length === 0) {
    // every contender of this round conceded — reopen among whoever is left alive.
    const alive = aliveSeats(ctx.state);
    if (alive.length <= 1) return; // the game is ending; checkStateBasedActions handles it
    ctx.set((d) => {
      d.firstPlayer!.round++;
      d.firstPlayer!.contenders = alive;
    });
    openRollRequests(ctx, alive, ctx.state.firstPlayer!.round);
    return;
  }
  const rolled = new Map(fp.rolls.filter((r) => r.round === fp.round).map((r) => [r.seat, r.result]));
  if (!contenders.every((s) => rolled.has(s))) return; // still waiting — `open` already matches exactly

  const best = Math.max(...contenders.map((s) => rolled.get(s)!));
  const winners = contenders.filter((s) => rolled.get(s) === best);
  if (winners.length > 1) {
    ctx.emit({ type: 'startingRollTied', round: fp.round, seats: winners }, (d) => {
      d.firstPlayer!.round++;
      d.firstPlayer!.contenders = winners;
    });
    openRollRequests(ctx, winners, ctx.state.firstPlayer!.round);
    return;
  }
  chooseFirstPlayer(ctx, winners[0]!);
}

function chooseFirstPlayer(ctx: Ctx, seat: Seat): void {
  ctx.emit({ type: 'startingPlayerChosen', seat, rule: 'd20' }, (d) => {
    d.turn.active = seat;
    d.turn.startingPlayer = seat;
    d.firstPlayer!.chosen = seat;
  });
  beginMulligans(ctx);
}
