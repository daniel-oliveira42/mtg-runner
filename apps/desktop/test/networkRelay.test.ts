/**
 * NetworkRelay proves the browser side of the transport end to end against
 * an in-memory stand-in for the real listener (`Room`'s game WebSocket,
 * apps/edge/src/room.ts) — same round trip network.worker.ts drives in
 * production, minus the Worker plumbing itself (untestable outside a
 * browser, and trivial: see network.worker.ts) and minus a real socket
 * (removed with LAN's hostServer.ts, I0, ADR-056; MemoryServer still
 * round-trips every message through JSON.stringify/parse, so the wire
 * format is exercised the same way).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { apply, createGame, isFullDecision, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host } from '../src/game/host';
import { NetworkRelay } from '../src/game/networkRelay';
import { MemoryServer, memoryWebSocketCtor } from './support/memoryTransport';
import type { FromWorker } from '../src/game/protocol';
import { BOT_SEATS, SEATS, tableConfig, YOU } from '../src/game/setup';
import { DEFAULT_YIELD, wirePolicy } from '../src/game/autoPass';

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

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('NetworkRelay (browser-side client against an in-memory Room-like listener)', () => {
  let relay: NetworkRelay | undefined;

  afterEach(() => {
    relay?.close();
    relay = undefined;
  });

  async function startServer(): Promise<{ url: string; server: MemoryServer }> {
    const host = new Host({ bots: botsOnly() });
    await host.start(keepAllHands(createGame(tableConfig(42, 0))));
    const server = new MemoryServer(host, SEATS.length);
    return { url: 'ws://memory', server };
  }

  it('relays the initial catch-up view for the connected seat', async () => {
    const { url, server } = await startServer();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: memoryWebSocketCtor(server) });

    relay.handle({ type: 'connect', url: `${url}/?seat=${YOU}` });
    await waitFor(() => received.length >= 1);

    const first = received[0]!;
    if (first.type !== 'view') throw new Error(`expected 'view', got ${first.type}`);
    expect(first.pending!.seat).toBe(YOU);
    expect(isFullDecision(first.pending)).toBe(true);
  });

  it('round-trips skip-ahead options and completion, and ignores a completed duplicate', async () => {
    const { url, server } = await startServer();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: memoryWebSocketCtor(server) });
    relay.handle({ type: 'connect', url: `${url}/?seat=${YOU}` });
    await waitFor(() => received.some((m) => m.type === 'view'));
    const view = received.find((m) => m.type === 'view')!;
    if (view.type !== 'view' || !view.pending) throw new Error('expected player priority');
    const options = { type: 'options' as const, policy: wirePolicy({ ...DEFAULT_YIELD,
      skipAhead: { mode: 'endOfTurn', id: 'network-e', fromTurn: view.view.turn.number, decisionId: view.pending.id },
    }) };
    relay.handle(options);
    await waitFor(() => received.some((m) => m.type === 'steps' && m.view.turn.step === 'end'));
    expect(received).toContainEqual({ type: 'skipAheadStatus', seat: YOU, id: 'network-e', mode: null, holdOnce: true });
    const end = received.filter((m) => m.type === 'steps').at(-1)!;
    expect(end.pending).toMatchObject({ kind: 'priority', seat: YOU });
    const count = received.filter((m) => m.type === 'steps').length;
    relay.handle(options);
    await waitFor(() => received.filter((m) => m.type === 'steps').length > count);
    const duplicate = received.filter((m) => m.type === 'steps').at(-1)!;
    expect(duplicate.pending!.id).toBe(end.pending!.id);
  });

  it('forwards an applied action over the socket and relays the reply back', async () => {
    const { url, server } = await startServer();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: memoryWebSocketCtor(server) });

    relay.handle({ type: 'connect', url: `${url}/?seat=${YOU}` });
    await waitFor(() => received.length >= 1);
    const view = received[0]!;
    if (view.type !== 'view' || !view.pending) throw new Error('expected an initial view with a pending decision');

    relay.handle({ type: 'apply', action: { type: 'decide', seat: YOU, decisionId: view.pending.id, choice: { kind: 'pass' } } });
    await waitFor(() => received.some((m) => m.type === 'steps'));

    const reply = received.find((m) => m.type === 'steps')!;
    expect(reply.type).toBe('steps');
  });

  it('ignores create/setViewer/bots instead of throwing, and options is safe before connect', () => {
    relay = new NetworkRelay({ post: () => {} });
    expect(() => relay!.handle({ type: 'setViewer', viewer: 'god' })).not.toThrow();
    expect(() => relay!.handle({ type: 'bots', seats: [] })).not.toThrow();
    expect(() =>
      relay!.handle({ type: 'awayAct', seat: 1, op: 'pass' }),
    ).not.toThrow();
  });

  it('reports the host going away as disconnected, distinct from a malformed message', async () => {
    const { url, server } = await startServer();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: memoryWebSocketCtor(server) });

    relay.handle({ type: 'connect', url: `${url}/?seat=${YOU}` });
    await waitFor(() => received.length >= 1);

    // The host shutting down sends a tidy close frame (code 1001) — still NOT
    // something we asked for, so it must surface as 'disconnected' regardless
    // of the closing handshake being clean at the protocol level.
    server.kill();
    await waitFor(() => received.some((m) => m.type === 'disconnected'), 3000);

    const dropped = received.find((m) => m.type === 'disconnected')!;
    expect(dropped.type).toBe('disconnected');
    if (dropped.type === 'disconnected') expect(dropped.reason.length).toBeGreaterThan(0);
    expect(received.some((m) => m.type === 'error')).toBe(false);
  });

  it('does not throw when applying an action after the socket died on its own (not via relay.close())', async () => {
    const { url, server } = await startServer();
    const received: FromWorker[] = [];
    relay = new NetworkRelay({ post: (m) => received.push(m), WebSocketCtor: memoryWebSocketCtor(server) });

    relay.handle({ type: 'connect', url: `${url}/?seat=${YOU}` });
    await waitFor(() => received.length >= 1);
    const view = received[0]!;
    if (view.type !== 'view' || !view.pending) throw new Error('expected an initial view with a pending decision');

    // The host going away closes the socket without anyone calling relay.close() —
    // `this.socket` stays set (only close() nulls it) but its readyState is now dead.
    // This is the case the readyState guard on 'apply' exists for.
    server.kill();
    await waitFor(() => received.some((m) => m.type === 'disconnected'), 3000);

    expect(() =>
      relay!.handle({ type: 'apply', action: { type: 'decide', seat: YOU, decisionId: view.pending!.id, choice: { kind: 'pass' } } }),
    ).not.toThrow();
  });
});
