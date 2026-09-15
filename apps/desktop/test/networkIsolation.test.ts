/**
 * hostServer.test.ts proves isolation once, at the very first catch-up view,
 * for 2 of 4 seats. This proves it holds CONTINUOUSLY across a real multi-turn
 * game, with all 4 seats connected as real WebSocket clients and every single
 * decision — mulligan through combat — round-tripping over the real transport
 * (V1.2 passo 5/5), decided by a real LinearBot per seat instead of a
 * server-side one. Client-side bots, not `Host`'s own bot map, is the point:
 * it forces every decision through hostServer.ts/networkRelay's real wire
 * format instead of resolving server-side with no socket involved.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { isFullDecision, type PlayerView, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import { Host } from '../src/game/host';
import { createHostServer, type HostServerHandle } from '../src/server/hostServer';
import type { FromWorker, Pending } from '../src/game/protocol';
import { SEATS, tableConfig, YOU } from '../src/game/setup';

/** Safety valve, same spirit as engine's MAX_DECISIONS_PER_DRIVE — bounds the test's wall time
 *  instead of running an entire game to completion over real sockets. */
const DECISION_BUDGET = 250;

class AutoClient {
  readonly socket: WebSocket;
  readonly violations: string[] = [];
  private readonly bot: LinearBot;
  private opened: Promise<void>;
  /** A 'steps' message can carry zero events (a decision that yielded none) alongside a fresh
   *  `pending` — fall back to the last view actually seen rather than skipping the decision. */
  private lastView: PlayerView | undefined;
  /** objectIds some `revealed` event granted to this seat */
  private readonly granted = new Set<number>();
  over = false;

  constructor(
    url: string,
    private readonly seat: Seat,
    private readonly budget: { remaining: number },
  ) {
    this.bot = new LinearBot(seat);
    this.socket = new WebSocket(`${url}/?seat=${seat}`);
    this.opened = new Promise((resolve, reject) => {
      this.socket.once('open', () => resolve());
      this.socket.once('error', reject);
    });
    this.socket.on('message', (raw) => {
      void this.handle(JSON.parse(raw.toString()) as FromWorker);
    });
  }

  waitOpen(): Promise<void> {
    return this.opened;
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
        // ADR-045: the host skips project() for events that never paint
        // (priorityPassed/stepBegan) — nothing to check when there is no view
        if (step.view) this.checkView(step.view);
      }
      this.checkPending(m.pending);
      await this.maybeDecide(m.pending, m.steps.at(-1)?.view ?? this.lastView);
    } else if (m.type === 'view') {
      this.checkView(m.view);
      this.checkPending(m.pending);
      await this.maybeDecide(m.pending, m.view);
    }
    // 'error'/'disconnected' carry nothing isolation-relevant for this test.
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
    const choice = await this.bot.decide(view, pending);
    this.socket.send(JSON.stringify({ type: 'decide', seat: this.seat, decisionId: pending.id, choice }));
  }
}

async function waitFor(check: () => boolean, timeoutMs = 45000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('network isolation over a real multi-turn game (V1.2 passo 5/5)', () => {
  let handle: HostServerHandle | undefined;
  let clients: AutoClient[] = [];

  afterEach(async () => {
    for (const c of clients) c.socket.close();
    clients = [];
    await handle?.close();
    handle = undefined;
  });

  // 250 real decisions round-tripping over 4 real sockets is comfortably real work — give it
  // more room than vitest's 5s default instead of racing the clock.
  it('never leaks a hand or full decision options to the wrong seat across a whole real game', async () => {
    const host = new Host({});
    await host.create(tableConfig(7, 0));
    handle = await createHostServer(host, { port: 0, seatCount: SEATS.length });
    const url = `ws://127.0.0.1:${handle.port}`;

    const budget = { remaining: DECISION_BUDGET };
    clients = SEATS.map((seat) => new AutoClient(url, seat, budget));
    await Promise.all(clients.map((c) => c.waitOpen()));

    await waitFor(() => budget.remaining <= 0 || clients.some((c) => c.over));

    const decisionsMade = DECISION_BUDGET - budget.remaining;
    expect(decisionsMade).toBeGreaterThan(20); // real progress happened, not an immediately-stuck game

    for (const c of clients) expect(c.violations).toEqual([]);
  }, 60000);

  // `hostServer.ts` never passes a `host` option to `WebSocketServer`, so it defers to Node's
  // default (all interfaces) — but that had never actually been exercised over anything but
  // 127.0.0.1/localhost. A friend on the LAN connects via the host's real IP, not loopback.
  it('accepts a connection over the machine\'s real LAN address, not just loopback', async () => {
    const lanAddress = Object.values(networkInterfaces())
      .flat()
      .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
    if (!lanAddress) {
      console.warn('no non-loopback IPv4 interface found in this environment — skipping');
      return;
    }

    const host = new Host({});
    await host.create(tableConfig(1, 0));
    handle = await createHostServer(host, { port: 0, seatCount: SEATS.length });

    const socket = new WebSocket(`ws://${lanAddress}:${handle.port}/?seat=${YOU}`);
    const opened = new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    const firstMessage = new Promise<FromWorker>((resolve) => socket.once('message', (raw) => resolve(JSON.parse(raw.toString()))));

    await opened;
    const msg = await firstMessage;
    expect(msg.type).toBe('view');

    socket.close();
  });
});
