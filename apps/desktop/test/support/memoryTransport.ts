/**
 * In-memory stand-in for the online transport (`Room`'s game WebSocket),
 * built for tests that used to run `hostServer.ts` (LAN, removed I0,
 * ADR-054) over a real loopback TCP socket. Every message still goes through
 * `JSON.stringify`/`JSON.parse` in both directions, so a test on top of this
 * still exercises the real wire format and `routeSeatMessage` — only the
 * socket itself is fake.
 *
 * `MemoryWebSocket` implements just the client surface `NetworkRelay` uses
 * (readyState/OPEN, send, close, onopen/onmessage/onerror/onclose) — the same
 * subset `FakeSocket` in networkRelay.reconnect.test.ts hand-rolls for its
 * deterministic retry tests, but wired to a real `Host` on the other end
 * instead of asserting on constructor calls.
 */
import type { Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { routeSeatMessage, type FromWorker } from '@mtg-runner/host';
import type { Host } from '../../src/game/host';

function seatFromUrl(url: string, seatCount: number): Seat | null {
  const raw = new URL(url, 'http://localhost').searchParams.get('seat');
  if (raw === null) return null;
  const seat = Number(raw);
  return Number.isInteger(seat) && seat >= 0 && seat < seatCount ? (seat as Seat) : null;
}

/** Bare-bones stand-in for the browser WebSocket client surface NetworkRelay actually uses. */
export class MemoryWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = MemoryWebSocket.CONNECTING;
  readonly OPEN = MemoryWebSocket.OPEN;
  readonly CLOSING = MemoryWebSocket.CLOSING;
  readonly CLOSED = MemoryWebSocket.CLOSED;
  readyState: number = MemoryWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;

  private seat: Seat | null = null;

  constructor(
    readonly url: string,
    private readonly server: MemoryServer,
  ) {
    // Real sockets never open synchronously in the same tick as `new WebSocket(...)`
    // — callers (NetworkRelay) rely on that, wiring onopen/onmessage right after.
    Promise.resolve().then(() => this.open());
  }

  private open(): void {
    if (this.readyState !== MemoryWebSocket.CONNECTING) return; // closed before the microtask ran
    const seat = seatFromUrl(this.url, this.server.seatCount);
    if (seat === null) {
      this.readyState = MemoryWebSocket.CLOSED;
      this.onclose?.({ code: 4000, reason: 'invalid or missing seat' });
      return;
    }
    this.seat = seat;
    this.readyState = MemoryWebSocket.OPEN;
    this.server.register(seat, this);
    this.onopen?.();
  }

  send(data: string): void {
    if (this.readyState !== MemoryWebSocket.OPEN || this.seat === null) {
      throw new Error('memory socket is not open');
    }
    const seat = this.seat;
    Promise.resolve().then(() => {
      if (this.readyState !== MemoryWebSocket.OPEN) return; // closed while the send was in flight
      void this.server.receive(seat, this, data);
    });
  }

  close(): void {
    if (this.readyState === MemoryWebSocket.CLOSED) return;
    this.readyState = MemoryWebSocket.CLOSED;
    if (this.seat !== null) this.server.unregister(this.seat, this);
    this.onclose?.({ code: 1000, reason: '' });
  }

  /** server → client delivery */
  _deliver(data: string): void {
    if (this.readyState !== MemoryWebSocket.OPEN) return;
    Promise.resolve().then(() => {
      if (this.readyState !== MemoryWebSocket.OPEN) return;
      this.onmessage?.({ data });
    });
  }

  /** server-initiated close — displacement (4409), server shutdown (1001), etc. */
  _forceClose(code: number, reason: string): void {
    if (this.readyState === MemoryWebSocket.CLOSED) return;
    this.readyState = MemoryWebSocket.CLOSED;
    this.seat = null;
    this.onclose?.({ code, reason });
  }
}

/**
 * The listening side: one `Host` reachable at a made-up "port" (really just
 * this object). `swapHost` simulates a deploy/restart landing a NEW Host
 * (restored from a snapshot) on the same address, the way `room.ts`'s
 * constructor does after a Durable Object eviction and `pnpm host` (removed)
 * used to do after a process restart — without needing a real TCP port.
 */
export class MemoryServer {
  private bySeat = new Map<Seat, MemoryWebSocket>();

  constructor(
    private host: Host,
    readonly seatCount: number,
  ) {}

  connect(url: string): MemoryWebSocket {
    return new MemoryWebSocket(url, this);
  }

  swapHost(host: Host): void {
    this.host = host;
  }

  /** register() is called by MemoryWebSocket once it "opens" (see open() above). */
  register(seat: Seat, client: MemoryWebSocket): void {
    // Displace, don't reject — same rule as room.ts/hostServer.ts (I4, ADR-050):
    // a reconnecting client's stale socket may not have noticed it's dead yet.
    const stale = this.bySeat.get(seat);
    this.bySeat.set(seat, client);
    this.host.connect(seat, (message: FromWorker) => client._deliver(JSON.stringify(message)));
    if (stale) stale._forceClose(4409, 'replaced');
  }

  unregister(seat: Seat, client: MemoryWebSocket): void {
    // Only the socket CURRENTLY holding the seat may drop it — a displaced
    // socket's belated close must not clobber the replacement that displaced it.
    if (this.bySeat.get(seat) !== client) return;
    this.bySeat.delete(seat);
    this.host.disconnect(seat);
  }

  async receive(seat: Seat, client: MemoryWebSocket, text: string): Promise<void> {
    if (client.readyState !== MemoryWebSocket.OPEN) return; // closed mid-flight
    if (text === 'ping') {
      client._deliver('pong');
      return;
    }
    await routeSeatMessage(this.host, seat, text, {
      makeBot: (s) => new LinearBot(s),
      reply: (m) => client._deliver(JSON.stringify(m)),
    });
  }

  /** Simulates the whole listener going away (process died, DO evicted) — a tidy close, code 1001. */
  kill(code = 1001, reason = 'host encerrado'): void {
    for (const client of [...this.bySeat.values()]) client._forceClose(code, reason);
    this.bySeat.clear();
  }
}

/**
 * `NetworkRelay` takes `WebSocketCtor?: typeof WebSocket` — a single-arg
 * `new Ctor(url)`. This binds a `MemoryServer` into that shape so a test can
 * pass it straight through, the same way `countingCtor()` binds an
 * instance-collecting array in networkRelay.reconnect.test.ts's fake-socket
 * describe block.
 */
export function memoryWebSocketCtor(server: MemoryServer): typeof WebSocket {
  class BoundMemoryWebSocket extends MemoryWebSocket {
    constructor(url: string) {
      super(url, server);
    }
  }
  return BoundMemoryWebSocket as unknown as typeof WebSocket;
}
