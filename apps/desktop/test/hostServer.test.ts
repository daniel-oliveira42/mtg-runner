/**
 * hostServer proves the same isolation host.test.ts proves, but over a real
 * loopback TCP socket instead of in-memory sinks — and adds the one thing
 * that only exists once there's a real sender: rejecting an action whose
 * `seat` doesn't match the socket that sent it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { apply, createGame, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import WebSocket from 'ws';
import { Host } from '../src/game/host';
import { createHostServer, type HostServerHandle } from '../src/server/hostServer';
import type { FromWorker } from '../src/game/protocol';
import { BOT_SEATS, SEATS, tableConfig, YOU } from '../src/game/setup';

function keepAllHands(r: StepResult): StepResult {
  const steps = [...r.steps];
  let cur = r;
  while (cur.pending?.kind === 'mulligan') {
    cur = apply(cur.state, { type: 'decide', seat: cur.pending.seat, decisionId: cur.pending.id, choice: { kind: 'mulligan', keep: true } });
    steps.push(...cur.steps);
  }
  return { ...cur, steps };
}

function botsOnly(): Map<Seat, PlayerController> {
  return new Map(BOT_SEATS.map((s) => [s, new LinearBot(s)]));
}

class TestClient {
  readonly socket: WebSocket;
  readonly messages: FromWorker[] = [];
  closeInfo: { code: number; reason: string } | null = null;
  private opened: Promise<void>;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.socket.once('open', () => resolve());
      this.socket.once('error', reject);
    });
    this.socket.on('message', (raw) => this.messages.push(JSON.parse(raw.toString())));
    this.socket.once('close', (code, reason) => {
      this.closeInfo = { code, reason: reason.toString() };
    });
  }

  waitOpen(): Promise<void> {
    return this.opened;
  }

  send(action: unknown): void {
    this.socket.send(JSON.stringify(action));
  }

  async waitForMessages(count: number, timeoutMs = 2000): Promise<void> {
    const start = Date.now();
    while (this.messages.length < count) {
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${count} message(s), got ${this.messages.length}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  async waitForType<T extends FromWorker['type']>(
    type: T,
    timeoutMs = 2000,
  ): Promise<Extract<FromWorker, { type: T }>> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = this.messages.find((m): m is Extract<FromWorker, { type: T }> => m.type === type);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timed out waiting for ${type}, got ${this.messages.map((m) => m.type).join(',') || 'nothing'}`);
  }

  waitClosed(timeoutMs = 2000): Promise<{ code: number; reason: string }> {
    if (this.closeInfo) return Promise.resolve(this.closeInfo);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for close')), timeoutMs);
      this.socket.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString() });
      });
    });
  }
}

describe('hostServer (real WebSocket transport)', () => {
  let handle: HostServerHandle | undefined;

  afterEach(async () => {
    await handle?.close();
    handle = undefined;
  });

  async function startServer(): Promise<string> {
    const host = new Host({ bots: botsOnly() });
    await host.start(keepAllHands(createGame(tableConfig(42, 0))));
    handle = await createHostServer(host, { port: 0, seatCount: SEATS.length });
    return `ws://127.0.0.1:${handle.port}`;
  }

  it('delivers each connected seat only its own view and pending, over a real socket', async () => {
    const url = await startServer();
    const mine = new TestClient(`${url}/?seat=${YOU}`);
    const theirs = new TestClient(`${url}/?seat=${BOT_SEATS[0]}`);
    await Promise.all([mine.waitOpen(), theirs.waitOpen()]);
    await Promise.all([mine.waitForMessages(1), theirs.waitForMessages(1)]);

    const mineMsg = mine.messages[0]!;
    if (mineMsg.type !== 'view') throw new Error(`expected a 'view' message, got ${mineMsg.type}`);
    expect(mineMsg.pending!.seat).toBe(YOU);
    expect('options' in mineMsg.pending!).toBe(true); // full DecisionRequest for the decider
    expect(mineMsg.view.zones[YOU]!.hand.every((c) => !('hidden' in c))).toBe(true);

    const theirsMsg = theirs.messages[0]!;
    if (theirsMsg.type !== 'view') throw new Error(`expected a 'view' message, got ${theirsMsg.type}`);
    expect(theirsMsg.pending!.seat).toBe(YOU);
    expect('options' in theirsMsg.pending!).toBe(false); // PendingSummary only
    expect(theirsMsg.view.zones[YOU]!.hand.every((c) => 'hidden' in c)).toBe(true);

    mine.socket.close();
    theirs.socket.close();
  });

  it('rejects a connection with a missing or invalid seat', async () => {
    const url = await startServer();

    const missing = new TestClient(url);
    expect((await missing.waitClosed()).code).toBe(4000);

    const invalid = new TestClient(`${url}/?seat=99`);
    expect((await invalid.waitClosed()).code).toBe(4000);
  });

  it('displaces a stale connection instead of rejecting the new one (I4, ADR-048)', async () => {
    const url = await startServer();
    const first = new TestClient(`${url}/?seat=${YOU}`);
    await first.waitOpen();
    await first.waitForType('view');

    // The old socket never closes itself — same shape as a client racing its
    // own not-yet-delivered close notification after a reconnect.
    const second = new TestClient(`${url}/?seat=${YOU}`);
    await second.waitOpen();
    await second.waitForType('view');

    expect((await first.waitClosed()).code).toBe(4409);

    // The host must route to the NEW socket, not the displaced one.
    const view = await second.waitForType('view');
    second.send({ type: 'decide', seat: YOU, decisionId: view.pending!.id, choice: { kind: 'pass' } });
    await second.waitForType('steps');

    second.socket.close();
  });

  it('lets a seat reconnect after dropping and continues the live game, not a fresh one', async () => {
    const url = await startServer();
    const first = new TestClient(`${url}/?seat=${YOU}`);
    await first.waitOpen();
    const initial = await first.waitForType('view');
    const firstDecisionId = initial.pending!.id;

    // Advance the game once before dropping — a reconnect that got a FRESH game
    // instead of the live one would echo this same pre-drop decision back.
    first.send({ type: 'decide', seat: YOU, decisionId: firstDecisionId, choice: { kind: 'pass' } });
    await first.waitForType('steps');
    first.socket.close();
    await first.waitClosed();

    // Displacement means reconnecting no longer races a "still taken" 4000 —
    // the seat is free the instant the close handler drops it from `bySeat`.
    const second = new TestClient(`${url}/?seat=${YOU}`);
    await second.waitOpen();

    const reconnected = await second.waitForType('view');
    expect(reconnected.pending).not.toBeNull();
    expect(reconnected.pending!.id).not.toBe(firstDecisionId);

    second.socket.close();
  });

  it('rejects an action whose seat does not match the socket that sent it', async () => {
    const url = await startServer();
    const impostor = new TestClient(`${url}/?seat=${BOT_SEATS[0]}`);
    await impostor.waitOpen();
    await impostor.waitForType('view');

    impostor.send({ type: 'decide', seat: YOU, decisionId: 0, choice: { kind: 'pass' } });
    const reply = await impostor.waitForType('error');
    expect(reply.message).toMatch(/not your seat/);

    impostor.socket.close();
  });

  it('broadcasts presence when a human seat drops', async () => {
    const host = new Host({
      bots: new Map([
        [2 as Seat, new LinearBot(2)],
        [3 as Seat, new LinearBot(3)],
      ]),
    });
    await host.start(keepAllHands(createGame(tableConfig(42, 0))));
    handle = await createHostServer(host, { port: 0, seatCount: SEATS.length });
    const url = `ws://127.0.0.1:${handle.port}`;

    const a = new TestClient(`${url}/?seat=0`);
    const b = new TestClient(`${url}/?seat=1`);
    await Promise.all([a.waitOpen(), b.waitOpen()]);
    await a.waitForType('view');
    await b.waitForType('view');

    b.socket.close();
    await b.waitClosed();

    const start = Date.now();
    let away: Extract<FromWorker, { type: 'presence' }> | undefined;
    while (Date.now() - start < 2000) {
      away = [...a.messages].reverse().find((m): m is Extract<FromWorker, { type: 'presence' }> => m.type === 'presence');
      if (away?.away.includes(1)) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(away?.away).toContain(1);
    a.socket.close();
  });

  it('restarts the live table for every connected seat (new seed, same decks)', async () => {
    const host = new Host({ bots: botsOnly() });
    await host.create(tableConfig(42, 0));
    handle = await createHostServer(host, { port: 0, seatCount: SEATS.length });
    const url = `ws://127.0.0.1:${handle.port}`;

    const mine = new TestClient(`${url}/?seat=${YOU}`);
    await mine.waitOpen();
    await mine.waitForType('view');

    mine.send({ type: 'restart' });
    const notice = await mine.waitForType('restarted');
    expect(notice.by).toBe(YOU);
    await mine.waitForType('steps');

    const after = host.getState();
    expect(after).not.toBeNull();
    expect(after!.pending?.kind).toBe('mulligan');
    expect(after!.seed).not.toBe(42);

    mine.socket.close();
  });
});
