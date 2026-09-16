/**
 * The deploy simulation (I4, ADR-048): hostA dies mid-game, a NEW Host restored
 * from its snapshot comes up on the SAME port (what room.ts's constructor does
 * after a Durable Object eviction, and what a restarted `pnpm host` does), and
 * NetworkRelay finds its way back on its own — no manual "Reconectar" needed.
 *
 * The terminal-close and manual-close cases don't need a real socket, so they
 * run against a small fake WebSocket whose construction count proves whether a
 * retry was actually scheduled.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { apply, createGame, isFullDecision, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host } from '../src/game/host';
import { createHostServer, type HostServerHandle, type HostServerOptions } from '../src/server/hostServer';
import { NetworkRelay } from '../src/game/networkRelay';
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

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out binding port')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Rebinding the exact port a just-closed listener held can race the OS briefly. */
async function relisten(host: Host, opts: HostServerOptions, tries = 3): Promise<HostServerHandle> {
  let lastError: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await withTimeout(createHostServer(host, opts), 1000);
    } catch (e) {
      lastError = e;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('failed to rebind the port');
}

describe('NetworkRelay auto-reconnect over a real transport (I4, ADR-048)', () => {
  let handleA: HostServerHandle | undefined;
  let handleB: HostServerHandle | undefined;
  let relay: NetworkRelay | undefined;

  afterEach(async () => {
    relay?.close();
    relay = undefined;
    if (handleA) await handleA.close().catch(() => {});
    handleA = undefined;
    if (handleB) await handleB.close().catch(() => {});
    handleB = undefined;
  });

  it('reconnects on its own after the host dies and comes back on the same port, game intact', async () => {
    const hostA = new Host({ bots: botsOnly() });
    await hostA.start(keepAllHands(createGame(tableConfig(42, 0))));
    handleA = await createHostServer(hostA, { port: 0, seatCount: SEATS.length });
    const port = handleA.port;
    const url = `ws://127.0.0.1:${port}/?seat=${YOU}`;

    const received: FromWorker[] = [];
    // Real default backoff (~500ms first retry) on purpose: relisten() usually
    // binds well within that, so there's no tight race against a tiny fixed
    // delay — and a 15s test timeout leaves headroom for a slower CI box.
    relay = new NetworkRelay({ post: (m) => received.push(m), heartbeatMs: 0 });
    relay.handle({ type: 'connect', url });
    await waitFor(() => received.some((m) => m.type === 'view'));

    const firstView = received.find((m) => m.type === 'view')!;
    if (firstView.type !== 'view') throw new Error('expected a view');
    expect(isFullDecision(firstView.pending)).toBe(true);

    // "Deploy": hostA's process dies. room.ts's persist() already keeps a
    // snapshot this fresh after every submitted action — this is that snapshot.
    const snap = hostA.snapshot();
    expect(snap).not.toBeNull();
    await handleA.close();
    handleA = undefined;

    await waitFor(() => received.some((m) => m.type === 'disconnected' && m.retrying === true));

    // A NEW Host restored from the snapshot on the SAME port — exactly what the
    // Room DO's constructor does after an eviction (room.ts:93-107).
    const hostB = new Host({ bots: botsOnly() });
    hostB.restore(snap!);
    handleB = await relisten(hostB, { port, seatCount: SEATS.length });
    expect(handleB.port).toBe(port);

    await waitFor(() => received.filter((m) => m.type === 'view').length >= 2, 5000);

    const secondView = [...received].reverse().find((m) => m.type === 'view')!;
    if (secondView.type !== 'view') throw new Error('expected a view');
    // Rewind ring is deliberately outside the snapshot (ADR-045) — restored anchors are empty.
    expect(secondView.anchors).toEqual([]);
    // The live game, not a fresh one.
    expect(secondView.view.turn.number).toBe(firstView.view.turn.number);
  }, 15000);

  it('drops an action typed while disconnected instead of queuing it (no outbox)', async () => {
    const hostA = new Host({ bots: botsOnly() });
    await hostA.start(keepAllHands(createGame(tableConfig(42, 0))));
    handleA = await createHostServer(hostA, { port: 0, seatCount: SEATS.length });
    const port = handleA.port;
    const url = `ws://127.0.0.1:${port}/?seat=${YOU}`;

    const received: FromWorker[] = [];
    // Real default backoff (~500ms first retry) on purpose: relisten() usually
    // binds well within that, so there's no tight race against a tiny fixed
    // delay — and a 15s test timeout leaves headroom for a slower CI box.
    relay = new NetworkRelay({ post: (m) => received.push(m), heartbeatMs: 0 });
    relay.handle({ type: 'connect', url });
    await waitFor(() => received.some((m) => m.type === 'view'));
    const view = received.find((m) => m.type === 'view')!;
    if (view.type !== 'view') throw new Error('expected a view');
    const decisionId = view.pending!.id;

    const snap = hostA.snapshot()!;
    await handleA.close();
    handleA = undefined;
    await waitFor(() => received.some((m) => m.type === 'disconnected'));

    // Attempted while the socket is down — no outbox, so this must not throw
    // and must not be remembered for later (manual.* has no idempotency key
    // the way `decide` has via decisionId, so replaying it would be unsafe).
    expect(() =>
      relay!.handle({ type: 'apply', action: { type: 'decide', seat: YOU, decisionId, choice: { kind: 'pass' } } }),
    ).not.toThrow();

    const hostB = new Host({ bots: botsOnly() });
    hostB.restore(snap);
    handleB = await relisten(hostB, { port, seatCount: SEATS.length });
    await waitFor(() => received.filter((m) => m.type === 'view').length >= 2, 5000);

    // Still the SAME pending decision — the dropped action never silently landed.
    const reconnectedView = [...received].reverse().find((m) => m.type === 'view')!;
    if (reconnectedView.type !== 'view') throw new Error('expected a view');
    expect(reconnectedView.pending!.id).toBe(decisionId);
  }, 15000);

  it('answers a heartbeat ping with pong instead of surfacing it as an error', async () => {
    const hostA = new Host({ bots: botsOnly() });
    await hostA.start(keepAllHands(createGame(tableConfig(42, 0))));
    handleA = await createHostServer(hostA, { port: 0, seatCount: SEATS.length });
    const url = `ws://127.0.0.1:${handleA.port}/?seat=${YOU}`;

    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), heartbeatMs: 20, pongTimeoutMs: 500 });
    relay.handle({ type: 'connect', url });
    await waitFor(() => received.some((m) => m.type === 'view'));

    await new Promise((r) => setTimeout(r, 100)); // a few heartbeats round-trip

    expect(received.some((m) => m.type === 'error')).toBe(false);
    expect(received.some((m) => m.type === 'disconnected')).toBe(false);
  });
});

/** Bare-bones stand-in for the browser WebSocket, just enough for NetworkRelay. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = FakeSocket.CONNECTING;
  readonly OPEN = FakeSocket.OPEN;
  readonly CLOSING = FakeSocket.CLOSING;
  readonly CLOSED = FakeSocket.CLOSED;
  readyState: number = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  readonly sent: string[] = [];

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: '' });
  }

  // test-only helpers — not part of the real WebSocket surface
  triggerOpen(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  triggerServerClose(code: number, reason: string): void {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
}

function countingCtor(): { Ctor: typeof WebSocket; instances: FakeSocket[] } {
  const instances: FakeSocket[] = [];
  class Counting extends FakeSocket {
    constructor(url: string) {
      super(url);
      instances.push(this);
    }
  }
  return { Ctor: Counting as unknown as typeof WebSocket, instances };
}

describe('NetworkRelay retry scheduling (fake socket, deterministic)', () => {
  let relay: NetworkRelay | undefined;

  afterEach(() => {
    relay?.close();
    relay = undefined;
  });

  it('does not retry after a terminal close (1001 "room expired")', async () => {
    const { Ctor, instances } = countingCtor();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: Ctor, backoff: () => 5 });

    relay.handle({ type: 'connect', url: 'ws://fake/?seat=0' });
    expect(instances.length).toBe(1);
    instances[0]!.triggerOpen();
    instances[0]!.triggerServerClose(1001, 'room expired');

    const disc = received.find((m) => m.type === 'disconnected');
    expect(disc?.type).toBe('disconnected');
    if (disc?.type === 'disconnected') expect(disc.retrying).toBe(false);

    await new Promise((r) => setTimeout(r, 50)); // long enough for a wrongly-scheduled retry to fire
    expect(instances.length).toBe(1);
  });

  it('does not retry after being displaced (4409 "replaced")', async () => {
    const { Ctor, instances } = countingCtor();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: Ctor, backoff: () => 5 });

    relay.handle({ type: 'connect', url: 'ws://fake/?seat=0' });
    instances[0]!.triggerOpen();
    instances[0]!.triggerServerClose(4409, 'replaced');

    const disc = received.find((m) => m.type === 'disconnected');
    if (disc?.type === 'disconnected') expect(disc.retrying).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(instances.length).toBe(1);
  });

  it('retries an ordinary drop with backoff, reporting the attempt number', async () => {
    const { Ctor, instances } = countingCtor();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: Ctor, backoff: () => 10 });

    relay.handle({ type: 'connect', url: 'ws://fake/?seat=0' });
    instances[0]!.triggerOpen();
    instances[0]!.triggerServerClose(1006, '');

    const disc = received.find((m) => m.type === 'disconnected');
    if (disc?.type === 'disconnected') {
      expect(disc.retrying).toBe(true);
      expect(disc.attempt).toBe(1);
    }

    await new Promise((r) => setTimeout(r, 40));
    expect(instances.length).toBe(2); // the retry actually reconnected
  });

  it('cancels a pending retry timer on close()', async () => {
    const { Ctor, instances } = countingCtor();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: Ctor, backoff: () => 20 });

    relay.handle({ type: 'connect', url: 'ws://fake/?seat=0' });
    instances[0]!.triggerOpen();
    instances[0]!.triggerServerClose(1006, '');
    expect(instances.length).toBe(1);

    relay.close();
    await new Promise((r) => setTimeout(r, 60)); // well past the 20ms backoff
    expect(instances.length).toBe(1); // no second socket was ever constructed
  });

  it('gives up after maxAttempts and reports retrying:false', async () => {
    const { Ctor, instances } = countingCtor();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: Ctor, backoff: () => 1, maxAttempts: 2 });

    relay.handle({ type: 'connect', url: 'ws://fake/?seat=0' });
    // Every attempt fails outright — never reaches OPEN, so `attempt` keeps
    // accumulating instead of resetting (a successful open resets the counter,
    // which is exactly why this test must NOT call triggerOpen()).
    // initial connect + 2 retries (maxAttempts) = 3 sockets; the 3rd close is
    // the one that hits the cap and gives up instead of scheduling a 4th.
    for (let i = 0; i < 3; i++) {
      await waitFor(() => instances.length === i + 1, 500);
      instances[i]!.triggerServerClose(1006, '');
    }
    await new Promise((r) => setTimeout(r, 20));

    const last = [...received].reverse().find((m) => m.type === 'disconnected');
    if (last?.type === 'disconnected') expect(last.retrying).toBe(false);
    expect(instances.length).toBe(3);
  });
});
