/**
 * Libraries as the table handles them (ADR-029): shuffle, look through, put
 * the top back in a chosen order. The decisions here (`librarySearch`,
 * `arrangeTop`) show hidden cards, so `project` grants them only to the
 * deciding seat, and every move out of the library is an ordinary `cardMoved`.
 * A session may look at another player's library (`player` ≠ `seat`): the
 * owner sees only that someone is looking, and a card taken out goes to its
 * owner's zone — onto the battlefield under the looking seat's control.
 */
import type { DecisionRequest, Choice, ArrangeDestination, SearchDestination } from './decisions';
import type { ObjectId, Seat } from './ids';
import type { Draft } from 'immer';
import type { GameState, LibrarySession } from './state';
import { moveCard, orderOpen, setOpen, type Ctx } from './ctx';
import { shuffleInPlace } from './rng';

const ALL_SEARCH: SearchDestination[] = ['hand', 'battlefield', 'graveyard', 'exile', 'top', 'bottom'];
const ALL_ARRANGE: ArrangeDestination[] = ['top', 'bottom', 'hand', 'battlefield', 'graveyard', 'exile'];

export function shuffleLibrary(ctx: Ctx, seat: Seat): void {
  ctx.emit({ type: 'libraryShuffled', seat }, (d) => {
    const lib = d.zones[seat]!.library;
    shuffleInPlace(d.rng, lib);
    const moved = new Set(lib);
    // a card whose position was known is somewhere else now
    d.reveals = d.reveals.filter((r) => !moved.has(r.objectId));
  });
}

type SearchRequest = Extract<DecisionRequest, { kind: 'librarySearch' }>;
type ArrangeRequest = Extract<DecisionRequest, { kind: 'arrangeTop' }>;

/**
 * Asks `seat` a library decision. At the table each seat has its own session
 * in `GameState.open`, side by side, and nobody waits on anybody (R12). In the
 * scripted game it parks whatever was pending, one session at a time: the
 * decision on hold must come back exactly once.
 */
function openSession(ctx: Ctx, request: Omit<SearchRequest, 'id'> | Omit<ArrangeRequest, 'id'>): void {
  // An event, not `ctx.set`: the table renders the state of the last EVENT, and the
  // granted cards only exist in a projection of a state that holds this decision.
  const look = request.kind === 'librarySearch' ? 'search' : request.manualLook === 'all' ? 'all' : 'top';
  const event = { type: 'libraryOpened', seat: request.seat, player: request.player, look, count: request.cards.length } as const;
  if (ctx.state.play === 'table') {
    if (ctx.state.open.some((r) => r.seat === request.seat)) throw new Error('a library is already being looked at');
    ctx.emit(event, (d) => {
      const open = orderOpen(d, [...(d.open as DecisionRequest[]), { ...request, id: d.counters.decision++ } as DecisionRequest]);
      d.open = open;
      d.pending = open[0] ?? null;
    });
    return;
  }
  const current = ctx.state.pending;
  if (current?.kind === 'librarySearch' || current?.kind === 'arrangeTop') throw new Error('a library is already being looked at');
  if (current && ['targets', 'payment', 'chooseX', 'chooseModes'].includes(current.kind)) throw new Error('finish the current choice before looking at a library');
  ctx.emit(event, (d) => {
    d.suspended = current;
    d.pending = { ...request, id: d.counters.decision++ } as DecisionRequest;
  });
}

/** Takes an answered or cancelled session off the table: its seat's entry in `open`, or the scripted `pending`. */
export function closeSession(ctx: Ctx, p: LibrarySession): void {
  if (ctx.state.play === 'table') return setOpen(ctx, ctx.state.open.filter((r) => r.seat !== p.seat));
  ctx.set((d) => {
    d.pending = null;
  });
}

/** The library a manual look opens: `player`'s, your own by default — never one that left the game. */
function libraryOf(ctx: Ctx, seat: Seat, player: Seat = seat): Seat {
  const p = ctx.state.players[player];
  if (!p) throw new Error('no such player');
  if (p.lost) throw new Error('that player has left the game');
  return player;
}

export function openManualSearch(ctx: Ctx, seat: Seat, player?: Seat): void {
  const of = libraryOf(ctx, seat, player);
  const cards = [...ctx.state.zones[of]!.library];
  openSession(ctx, {
    seat,
    kind: 'librarySearch',
    player: of,
    cards,
    candidates: cards,
    max: cards.length,
    destinations: ALL_SEARCH,
    mustShuffle: false,
  });
}

export function openManualLookTop(ctx: Ctx, seat: Seat, count: number, player?: Seat): void {
  if (!Number.isInteger(count) || count < 1) throw new Error('look at one card or more');
  const of = libraryOf(ctx, seat, player);
  const cards = ctx.state.zones[of]!.library.slice(0, count);
  if (cards.length === 0) return;
  openSession(ctx, { seat, kind: 'arrangeTop', player: of, cards, destinations: ALL_ARRANGE, origin: 'manual', manualLook: 'top' });
}

export function openManualLookLibrary(ctx: Ctx, seat: Seat, player?: Seat): void {
  const of = libraryOf(ctx, seat, player);
  const cards = [...ctx.state.zones[of]!.library];
  if (cards.length === 0) return;
  openSession(ctx, { seat, kind: 'arrangeTop', player: of, cards, destinations: ALL_ARRANGE, origin: 'manual', manualLook: 'all' });
}

/** A library session, with anything that left the library meanwhile dropped. Its id is the next decision id. */
export function refreshSession(ctx: Ctx, p: LibrarySession): LibrarySession {
  const lib = new Set(ctx.state.zones[p.player]!.library);
  const cards = p.cards.filter((id) => lib.has(id));
  if (p.kind === 'arrangeTop') return { ...p, id: ctx.state.counters.decision, cards };
  return { ...p, id: ctx.state.counters.decision, cards, candidates: p.candidates.filter((id) => lib.has(id)), max: Math.min(p.max, cards.length) };
}

/**
 * Cards a session over another player's library sends to that player's hand:
 * the looking seat saw them, and the move must still name them to it. A
 * reveal to that seat alone, in the same event that closes the session; the
 * move itself drops it (`moveCard`).
 */
function keepSight(ctx: Ctx, d: Draft<GameState>, p: LibrarySession, picks: { objectId: ObjectId; to: string }[]): void {
  for (const x of picks) {
    if (x.to === 'hand' && ctx.state.cards[ctx.state.objects[x.objectId]!.cardId]!.owner !== p.seat) d.reveals.push({ objectId: x.objectId, to: [p.seat], until: null });
  }
}

function unique(ids: ObjectId[]): boolean {
  return new Set(ids).size === ids.length;
}

/** Applies a `librarySearch` answer; returns the new ids of the cards taken out of the library. */
export function finishSearch(ctx: Ctx, p: SearchRequest, choice: Extract<Choice, { kind: 'librarySearch' }>): ObjectId[] {
  const ids = choice.picks.map((x) => x.objectId);
  if (!unique(ids)) throw new Error('picked the same card twice');
  if (ids.length > p.max) throw new Error(`pick at most ${p.max}`);
  for (const pick of choice.picks) {
    if (!p.candidates.includes(pick.objectId)) throw new Error('that card cannot be picked');
    if (!p.destinations.includes(pick.to)) throw new Error(`cannot put it into ${pick.to}`);
  }
  const shuffle = !p.fromTop && (p.mustShuffle || choice.shuffle);
  const out = choice.picks.filter((x) => x.to !== 'top' && x.to !== 'bottom');
  const toTop = choice.picks.filter((x) => x.to === 'top').map((x) => x.objectId);
  // after the shuffle, so they stay where they were put
  const toBottom = choice.picks.filter((x) => x.to === 'bottom').map((x) => x.objectId);

  closeSession(ctx, p);
  ctx.emit({ type: 'librarySearched', seat: p.seat, player: p.player, found: out.length }, (d) => keepSight(ctx, d, p, out));
  const moved: ObjectId[] = [];
  for (const pick of out) {
    moved.push(
      moveCard(ctx, pick.objectId, pick.to as Exclude<SearchDestination, 'top' | 'bottom'>, 'search', {
        controller: p.seat,
        ...(pick.tapped || p.tapped ? { tapped: true } : {}),
      }),
    );
  }
  if (shuffle) shuffleLibrary(ctx, p.player);
  if (toTop.length || toBottom.length) {
    ctx.emit({ type: 'libraryArranged', seat: p.seat, player: p.player, top: toTop.length, bottom: toBottom.length }, (d) => {
      const z = d.zones[p.player]!;
      const placed = new Set([...toTop, ...toBottom]);
      z.library = [...toTop, ...z.library.filter((id) => !placed.has(id)), ...toBottom];
    });
  }
  return [...moved, ...toTop, ...toBottom];
}

export function finishArrange(ctx: Ctx, p: ArrangeRequest, choice: Extract<Choice, { kind: 'arrangeTop' }>): ObjectId[] {
  const manual = p.origin === 'manual' && !!p.manualLook;
  if (choice.shuffle !== undefined && typeof choice.shuffle !== 'boolean') throw new Error('shuffle must be a boolean');
  if (choice.shuffle && !manual) throw new Error('only a manual look can shuffle');
  const ids = choice.placements.map((x) => x.objectId);
  if (!unique(ids) || ids.length !== p.cards.length || !p.cards.every((id) => ids.includes(id))) {
    throw new Error('place every looked-at card exactly once');
  }
  const lib = ctx.state.zones[p.player]!.library;
  for (const x of choice.placements) {
    if (!lib.includes(x.objectId)) throw new Error('that card is no longer in the library');
    if (!p.destinations.includes(x.to)) throw new Error(`cannot put it into ${x.to}`);
    if (x.to === 'battlefield' && !manual) throw new Error('only a manual look can put cards onto the battlefield');
    if (x.tapped !== undefined && (!manual || x.to !== 'battlefield' || typeof x.tapped !== 'boolean')) throw new Error('tapped is only offered for manual battlefield entry');
  }

  const top = choice.placements.filter((x) => x.to === 'top').map((x) => x.objectId);
  const bottom = choice.placements.filter((x) => x.to === 'bottom').map((x) => x.objectId);
  const away = choice.placements.filter((x) => x.to !== 'top' && x.to !== 'bottom');

  closeSession(ctx, p);
  ctx.emit({ type: 'libraryArranged', seat: p.seat, player: p.player, top: top.length, bottom: bottom.length }, (d) => {
    const z = d.zones[p.player]!;
    const looked = new Set(p.cards);
    const rest = z.library.filter((id) => !looked.has(id));
    z.library = [...top, ...away.map((x) => x.objectId), ...rest, ...bottom];
    d.reveals = d.reveals.filter((r) => manual ? lib.indexOf(r.objectId) === z.library.indexOf(r.objectId) : !looked.has(r.objectId));
    keepSight(ctx, d, p, away);
  });
  const moved = away.map((x) => moveCard(ctx, x.objectId, x.to as 'graveyard' | 'exile' | 'hand' | 'battlefield', 'search', {
    controller: p.seat,
    ...(x.tapped ? { tapped: true } : {}),
  }));
  if (choice.shuffle) shuffleLibrary(ctx, p.player);
  return moved;
}
