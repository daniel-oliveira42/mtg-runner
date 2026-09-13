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

  it('rejects a connection with a missing, invalid, or already-taken seat', async () => {
    const url = await startServer();

    const missing = new TestClient(url);
    expect((await missing.waitClosed()).code).toBe(4000);

    const invalid = new TestClient(`${url}/?seat=99`);
    expect((await invalid.waitClosed()).code).toBe(4000);

    const first = new TestClient(`${url}/?seat=${YOU}`);
    await first.waitOpen();
    const duplicate = new TestClient(`${url}/?seat=${YOU}`);
    expect((await duplicate.waitClosed()).code).toBe(4000);

    first.socket.close();
  });

  it('lets a seat reconnect after dropping and continues the live game, not a fresh one', async () => {
    const url = await startServer();
    const first = new TestClient(`${url}/?seat=${YOU}`);
    await first.waitOpen();
    await first.waitForMessages(1);
    const initial = first.messages[0]!;
    if (initial.type !== 'view') throw new Error(`expected a 'view' message, got ${initial.type}`);
    const firstDecisionId = initial.pending!.id;

    // Advance the game once before dropping — a reconnect that got a FRESH game
    // instead of the live one would echo this same pre-drop decision back.
    first.send({ type: 'decide', seat: YOU, decisionId: firstDecisionId, choice: { kind: 'pass' } });
    await first.waitForMessages(2);
    first.socket.close();
    await first.waitClosed();

    // hostServer's close handler frees the seat asynchronously relative to the
    // client's own close event, so retry briefly instead of assuming it already ran.
    let second: TestClient | undefined;
    const start = Date.now();
    while (!second && Date.now() - start < 2000) {
      const attempt = new TestClient(`${url}/?seat=${YOU}`);
      await attempt.waitOpen();
      await new Promise((r) => setTimeout(r, 20));
      if (attempt.closeInfo?.code === 4000) continue; // still taken, retry
      second = attempt;
    }
    if (!second) throw new Error('timed out reclaiming the seat');

    await second.waitForMessages(1);
    const reconnected = second.messages[0]!;
    if (reconnected.type !== 'view') throw new Error(`expected a 'view' catch-up, got ${reconnected.type}`);
    expect(reconnected.pending).not.toBeNull();
    expect(reconnected.pending!.id).not.toBe(firstDecisionId);

    second.socket.close();
  });

  it('rejects an action whose seat does not match the socket that sent it', async () => {
    const url = await startServer();
    const impostor = new TestClient(`${url}/?seat=${BOT_SEATS[0]}`);
    await impostor.waitOpen();
    await impostor.waitForMessages(1); // the initial catch-up view

    impostor.send({ type: 'decide', seat: YOU, decisionId: 0, choice: { kind: 'pass' } });
    await impostor.waitForMessages(2);

    const reply = impostor.messages[1]!;
    if (reply.type !== 'error') throw new Error(`expected an 'error' message, got ${reply.type}`);
    expect(reply.message).toMatch(/not your seat/);

    impostor.socket.close();
  });
});
