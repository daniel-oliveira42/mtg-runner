/**
 * route.test.ts (@mtg-runner/host) proves routeSeatMessage's parsing once,
 * in isolation. This proves the isolation that actually matters CONTINUOUSLY
 * across a real multi-turn game, with all 4 seats connected as clients and
 * every single decision — mulligan through combat — round-tripping through
 * JSON.stringify/parse (MemoryServer, replacing LAN's hostServer.ts, removed
 * I0/ADR-056), decided by a real LinearBot per seat instead of a server-side
 * one. Client-side bots, not `Host`'s own bot map, is the point: it forces
 * every decision through the wire format instead of resolving server-side
 * with no socket involved.
 *
 * Both play modes: the scripted game above, and the hand-played table, where
 * the test itself drives the gestures that move hidden cards (draw, search —
 * one of them in another seat's library —, face-down exile — one of them for
 * another seat, which may look at it —, a card put on top, a face-down
 * permanent). In both, every event a seat receives
 * is checked against what that seat sees, and no message carries the seed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { findVisibleObject, hidesFace, isFullDecision, type Action, type GameConfig, type GameEvent, type PlayerView, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host } from '../src/game/host';
import { MemoryServer, MemoryWebSocket } from './support/memoryTransport';
import type { FromWorker, Pending } from '../src/game/protocol';
import { SEATS, tableConfig } from '../src/game/setup';

/** Safety valve, same spirit as engine's MAX_DECISIONS_PER_DRIVE — bounds the test's wall time
 *  instead of running an entire game to completion. */
const DECISION_BUDGET = 250;

type CardMoved = Extract<GameEvent, { type: 'cardMoved' }>;

class AutoClient {
  readonly socket: MemoryWebSocket;
  readonly violations: string[] = [];
  /** every cardMoved this seat received, as received */
  readonly moves: CardMoved[] = [];
  private readonly bot: LinearBot;
  private opened: Promise<void>;
  /** A 'steps' message can carry zero events (a decision that yielded none) alongside a fresh
   *  `pending` — fall back to the last view actually seen rather than skipping the decision. */
  private lastView: PlayerView | undefined;
  /** objectIds some `revealed` event granted to this seat */
  private readonly granted = new Set<number>();
  /** objectIds a library session of this seat showed it — a card it took stays known to it on the way out */
  private readonly looked = new Set<number>();
  /** table mode: take one mulligan, so the redeal is part of what gets checked */
  private mulliganLeft: boolean;
  /** table mode: the test's own search takes the first card to the hand */
  private readonly table: boolean;
  over = false;

  constructor(
    server: MemoryServer,
    private readonly seat: Seat,
    private readonly budget: { remaining: number },
    opts: { table?: boolean } = {},
  ) {
    this.bot = new LinearBot(seat);
    this.table = !!opts.table;
    this.mulliganLeft = this.table;
    this.socket = server.connect(`ws://memory/?seat=${seat}`);
    this.opened = new Promise((resolve, reject) => {
      this.socket.onopen = () => resolve();
      this.socket.onerror = () => reject(new Error('socket error'));
    });
    this.socket.onmessage = (ev) => {
      if (/"seed"/.test(ev.data)) this.violations.push(`seat ${this.seat}: a message carried a seed`);
      void this.handle(JSON.parse(ev.data) as FromWorker);
    };
  }

  waitOpen(): Promise<void> {
    return this.opened;
  }

  act(action: Action): void {
    this.socket.send(JSON.stringify(action));
  }

  private async handle(m: FromWorker): Promise<void> {
    if (m.type === 'over') {
      this.over = true;
      return;
    }
    if (m.type === 'steps') {
      for (const step of m.steps) {
        const e = step.event;
        if (e.type === 'revealed' && (e.to === 'all' || e.to.includes(this.seat))) for (const id of e.objectIds) this.granted.add(id);
        if (e.type === 'cardMoved') this.checkMove(e, step.view);
        // ADR-045: the host skips project() for events that never paint
        // (priorityPassed/stepBegan) — nothing to check when there is no view
        if (step.view) this.checkView(step.view);
      }
      this.checkView(m.view);
      this.checkPending(m.pending);
      await this.maybeDecide(m.pending, m.view);
    } else if (m.type === 'view') {
      this.checkView(m.view);
      this.checkPending(m.pending);
      await this.maybeDecide(m.pending, m.view);
    }
    // 'error'/'disconnected' carry nothing isolation-relevant for this test.
  }

  /**
   * A move names its card only when this seat saw that card where it left
   * (the view before the step) or where it landed (the step's own view). The
   * stack is public: a cast lands there one step before its `spellCast`
   * puts the item, and the card, in everyone's view.
   */
  private checkMove(e: CardMoved, after: PlayerView | undefined): void {
    this.moves.push(e);
    if (e.cardId === null) {
      if (e.oldObjectId !== null) this.violations.push(`seat ${this.seat}: hidden move kept its old object ${e.oldObjectId}`);
      return;
    }
    const from = this.lastView && e.oldObjectId !== null ? findVisibleObject(this.lastView, e.oldObjectId) : null;
    const to = after ? findVisibleObject(after, e.newObjectId) : null;
    if (from?.cardId !== e.cardId && to?.cardId !== e.cardId && !e.ceased && e.to !== 'stack') {
      this.violations.push(`seat ${this.seat}: learned card ${e.cardId} (${e.from} → ${e.to} of seat ${e.owner}) without seeing it`);
    }
  }

  /**
   * Own hand always fully visible; every other seat's hand a hidden placeholder, except a card
   * a `revealed` event this seat actually received granted to it (a snarl's reveal, ADR-028).
   */
  private checkView(view: PlayerView): void {
    this.lastView = view;
    const own = view.zones[this.seat];
    if (own && !own.hand.every((c) => !('hidden' in c))) {
      this.violations.push(`seat ${this.seat}: own hand had a hidden placeholder`);
    }
    for (const other of SEATS) {
      if (other === this.seat) continue;
      const z = view.zones[other];
      if (z && !z.hand.every((c) => 'hidden' in c || this.granted.has(c.objectId))) {
        this.violations.push(`seat ${this.seat}: saw seat ${other}'s hand contents`);
      }
    }
    // another seat's face-down permanent: a nameless 2/2, no card, oracle or print id
    for (const o of view.battlefield) {
      if (!o.faceDown || o.controller === this.seat || this.granted.has(o.objectId)) continue;
      if (!hidesFace(o) || o.name !== '' || o.cardId >= 0 || o.printId !== undefined) {
        this.violations.push(`seat ${this.seat}: saw the face of seat ${o.controller}'s face-down permanent ${o.objectId}`);
      }
    }
    // a library card: only those of this seat's own session, whoever's library it is, or shown to it
    const p = view.pending;
    if (p && isFullDecision(p) && p.seat === this.seat && (p.kind === 'librarySearch' || p.kind === 'arrangeTop')) for (const id of p.cards) this.looked.add(id);
    view.zones.forEach((z, owner) => {
      for (const { card } of z.libraryRevealed) {
        if (!this.looked.has(card.objectId) && !this.granted.has(card.objectId)) this.violations.push(`seat ${this.seat}: saw card ${card.objectId} of seat ${owner}'s library`);
      }
    });
    // another seat's face-down exile: hidden, unless this seat exiled it or was shown it
    for (const other of SEATS) {
      if (other === this.seat) continue;
      for (const c of view.zones[other]?.exile ?? []) {
        if ('hidden' in c || !c.faceDown || c.exiledBy === this.seat || this.granted.has(c.objectId)) continue;
        this.violations.push(`seat ${this.seat}: saw seat ${other}'s face-down exile ${c.objectId}`);
      }
    }
  }

  /** Full DecisionRequest only for the decider; PendingSummary (no options) for everyone else. */
  private checkPending(pending: Pending): void {
    if (!pending) return;
    if (pending.seat === this.seat) {
      if (!isFullDecision(pending)) this.violations.push(`seat ${this.seat}: decider got a summary, not full options`);
    } else if (isFullDecision(pending)) {
      this.violations.push(`seat ${this.seat}: saw full options for seat ${pending.seat}'s own decision`);
    }
  }

  private async maybeDecide(pending: Pending, view: PlayerView | undefined): Promise<void> {
    if (!pending || !view || pending.seat !== this.seat || !isFullDecision(pending)) return;
    if (this.budget.remaining <= 0) return;
    this.budget.remaining--;
    const decide = (choice: unknown) =>
      this.socket.send(JSON.stringify({ type: 'decide', seat: this.seat, decisionId: pending.id, choice }));
    if (pending.kind === 'mulligan' && this.mulliganLeft && pending.canMulligan) {
      this.mulliganLeft = false;
      return decide({ kind: 'mulligan', keep: false });
    }
    if (this.table && pending.kind === 'librarySearch') {
      return decide({ kind: 'librarySearch', picks: [{ objectId: pending.candidates[0]!, to: 'hand' }], shuffle: false });
    }
    decide(await this.bot.decide(view, pending));
  }
}

async function waitFor(check: () => boolean, timeoutMs = 45000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('seat isolation over a real multi-turn game (I0/ADR-056, was V1.2 passo 5/5)', () => {
  let clients: AutoClient[] = [];

  afterEach(() => {
    for (const c of clients) c.socket.close();
    clients = [];
  });

  // 250 real decisions round-tripping over 4 clients is comfortably real work — give it
  // more room than vitest's 5s default instead of racing the clock.
  it('never leaks a hand, a card id or full decision options to the wrong seat across a whole real game', async () => {
    const host = new Host({});
    await host.create(tableConfig(7, 0));
    const server = new MemoryServer(host, SEATS.length);

    const budget = { remaining: DECISION_BUDGET };
    clients = SEATS.map((seat) => new AutoClient(server, seat, budget));
    await Promise.all(clients.map((c) => c.waitOpen()));

    await waitFor(() => budget.remaining <= 0 || clients.some((c) => c.over));

    const decisionsMade = DECISION_BUDGET - budget.remaining;
    expect(decisionsMade).toBeGreaterThan(20); // real progress happened, not an immediately-stuck game

    for (const c of clients) expect(c.violations).toEqual([]);
    // the opponents' deal reached every seat without card ids
    for (const c of clients) expect(c.moves.some((e) => e.cardId === null)).toBe(true);
  }, 60000);

  it('the hand-played table hides mulligans, draws, searches (own or another library), face-down exiles, tucks and face-down permanents from the other seats', async () => {
    const base = tableConfig(7, 0);
    const config: GameConfig = { ...base, play: 'table', players: base.players.map(({ manualAllowed: _, ...p }) => p) };
    const host = new Host({});
    await host.create(config);
    const server = new MemoryServer(host, SEATS.length);

    const budget = { remaining: DECISION_BUDGET };
    clients = SEATS.map((seat) => new AutoClient(server, seat, budget, { table: true }));
    await Promise.all(clients.map((c) => c.waitOpen()));
    await waitFor(() => host.getState()!.turn.number >= 1 && host.getState()!.open.length === 0);

    const state = () => host.getState()!;
    const hand = (seat: Seat) => state().zones[seat]!.hand;
    clients[0]!.act({ type: 'manual.draw', seat: 0, player: 0, count: 1 });
    clients[1]!.act({ type: 'manual.searchLibrary', seat: 1 });
    clients[2]!.act({ type: 'manual.moveCard', seat: 2, objectId: hand(2)[0]!, to: 'exile', faceDown: true });
    clients[3]!.act({ type: 'manual.moveCard', seat: 3, objectId: hand(3)[0]!, to: 'library', position: 'top' });
    clients[0]!.act({ type: 'manual.moveCard', seat: 0, objectId: hand(0)[1]!, to: 'battlefield', faceDown: true });
    clients[1]!.act({ type: 'manual.moveCard', seat: 1, objectId: hand(1)[0]!, to: 'exile', faceDown: true, exiledBy: 3 });
    clients[2]!.act({ type: 'manual.searchLibrary', seat: 2, player: 3 });

    // [owner, the move, a seat besides the owner that may see it]
    const gestures: [Seat, (e: CardMoved) => boolean, Seat?][] = [
      [0, (e) => e.reason === 'draw' && e.to === 'hand' && e.from === 'library'],
      [1, (e) => e.reason === 'search' && e.to === 'hand'],
      [2, (e) => e.from === 'hand' && e.to === 'exile'],
      [3, (e) => e.from === 'hand' && e.to === 'library'],
      [0, (e) => e.from === 'hand' && e.to === 'battlefield' && !!e.faceDown],
      [1, (e) => e.from === 'hand' && e.to === 'exile', 3],
      // seat 2 takes a card of seat 3's library: it goes to its owner's hand
      [3, (e) => e.reason === 'search' && e.to === 'hand', 2],
    ];
    // every gesture after the deal, as each seat received it
    const after = (c: AutoClient, owner: Seat, match: (e: CardMoved) => boolean) =>
      c.moves.slice(c.moves.map((e) => e.reason).lastIndexOf('mulligan') + 1).filter((e) => e.owner === owner && match(e));
    await waitFor(() => clients.every((c) => gestures.every(([owner, match]) => after(c, owner, match).length > 0)));

    for (const c of clients) expect(c.violations).toEqual([]);
    for (const [owner, match, looker] of gestures) {
      for (const seat of SEATS) {
        const seen = after(clients[seat]!, owner, match);
        if (seat === looker) expect(seen.every((e) => e.cardId !== null), `seat ${seat}, exiled or searched by it`).toBe(true);
        else if (seat === owner) expect(seen.every((e) => e.cardId !== null), `seat ${seat}, own gesture`).toBe(true);
        else expect(seen.every((e) => e.cardId === null), `seat ${seat}, seat ${owner}'s gesture`).toBe(true);
      }
    }
    // the mulligan: each seat's redeal is hidden from the other three
    for (const c of clients) {
      expect(c.moves.some((e) => e.reason === 'mulligan')).toBe(true);
    }
    for (const seat of SEATS) {
      const others = clients.filter((_, i) => i !== seat);
      for (const c of others) {
        expect(c.moves.filter((e) => e.owner === seat && (e.reason === 'mulligan' || e.reason === 'draw')).every((e) => e.cardId === null)).toBe(true);
      }
    }
  }, 60000);
});
