import { tr } from '../i18n';
/**
 * The browser side of the online transport (ADR-021, ADR-043): relays
 * ToWorker/FromWorker over a real WebSocket to the edge Worker's `Room`
 * Durable Object instead of running a local Host. useTable.ts doesn't need
 * to know which Worker it's talking to — both speak the same protocol.ts
 * messages. (LAN's `hostServer.ts`, the listening side this used to also
 * talk to, was removed in I0, ADR-056 — online is the only transport now.)
 *
 * Lives outside network.worker.ts on purpose, same reasoning as drive.ts and
 * host.ts: no `self`, no postMessage, testable with a plain in-memory `post`
 * and an injectable WebSocket constructor (see test/support/memoryTransport.ts).
 *
 * A connection is bound to exactly one seat for its whole lifetime — decided
 * by the URL's `?seat=` at connect time, server-side (room.ts). The host
 * owns the game, the bots, and what each seat may see, so `create`,
 * `setViewer` and `bots` don't apply to a network client. `options` is the
 * seat's own yield policy and is forwarded (the host applies it to `?seat=`).
 *
 * Auto-reconnect (I4, ADR-050): a deploy of the edge Worker evicts the
 * connection but not the game — `Room`/`Host` snapshot and restore
 * GameState, so the fix on this side is purely "come back and ask for a
 * view again". No outbox: while the socket is down nobody else can act
 * either (the room is frozen), and `manual.*` actions have no idempotency key
 * the way `decide` does via `decisionId`, so anything not already sent is
 * simply dropped rather than risk a double-apply on reconnect.
 */
import { backoffMs as defaultBackoffMs, isTerminalClose, MAX_ATTEMPTS, reasonCopy } from './reconnect';
import type { FromWorker, ToWorker } from './protocol';

const DEFAULT_HEARTBEAT_MS = 25_000;
const DEFAULT_PONG_TIMEOUT_MS = 8_000;

export interface NetworkRelayDeps {
  post: (message: FromWorker) => void;
  /** injectable for tests; defaults to the ambient WebSocket (browser global or Node's built-in client) */
  WebSocketCtor?: typeof WebSocket;
  /** ms between heartbeat pings while connected; 0 disables. Default 25s, low in tests. */
  heartbeatMs?: number;
  /** ms to wait for a 'pong' before treating the socket as half-open and forcing a reconnect. Default 8s. */
  pongTimeoutMs?: number;
  /** attempts before giving up and reporting a dead end (`retrying: false`). Default 8. */
  maxAttempts?: number;
  /** injectable backoff schedule for deterministic tests. Defaults to reconnect.ts's backoffMs. */
  backoff?: (attempt: number) => number;
}

/** Asks the room for lean `steps` (host wireDelta.ts); a room without it ignores the flag. */
export function withWireDelta(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set('wire', 'delta');
    return u.toString();
  } catch {
    return url;
  }
}

export class NetworkRelay {
  private socket: WebSocket | null = null;
  /**
   * Whether the CURRENT socket's close was requested by us (close(), or a fresh
   * connect() superseding it) rather than something happening to us. `wasClean`
   * isn't the right signal here: a server-initiated close (host shutting down,
   * or explicitly dropping a seat) completes a tidy closing handshake too, so
   * `wasClean` would be true even though the player did nothing and needs to
   * know they got disconnected.
   */
  private intentionalClose = false;
  private url: string | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: NetworkRelayDeps) {}

  handle(m: ToWorker): void {
    switch (m.type) {
      case 'connect':
        this.attempt = 0;
        this.connect(m.url);
        return;
      // Guard against a dead-but-not-yet-nulled socket: send() on a CLOSING/CLOSED
      // socket throws in both browser WebSocket and Node's `ws` client. onclose/
      // onerror already told the UI we're disconnected, so just drop it here —
      // deliberately not queued: see the file header on why there's no outbox.
      case 'apply':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m.requestId ? { ...m.action, requestId: m.requestId } : m.action));
        else if (m.requestId) this.deps.post({ type: 'actionResult', requestId: m.requestId, ok: false });
        return;
      case 'options':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'awayAct':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'rewindRequest':
      case 'rewindRespond':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'restart':
      case 'restartRespond':
      case 'ping':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'create':
      case 'setViewer':
      case 'bots':
        return;
    }
  }

  close(): void {
    this.intentionalClose = true;
    this.url = null;
    this.clearTimers();
    this.socket?.close();
    this.socket = null;
  }

  private clearTimers(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private connect(url: string): void {
    this.url = url;
    this.intentionalClose = true; // superseding whatever connection (if any) came before
    this.clearTimers();
    this.socket?.close();

    this.intentionalClose = false;
    const Ctor = this.deps.WebSocketCtor ?? WebSocket;
    const socket = new Ctor(withWireDelta(url));
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.startHeartbeat();
    };

    socket.onmessage = (ev) => {
      const raw = ev.data.toString();
      if (raw === 'pong') {
        if (this.pongTimer) {
          clearTimeout(this.pongTimer);
          this.pongTimer = null;
        }
        return;
      }
      try {
        this.deps.post(JSON.parse(raw) as FromWorker);
      } catch {
        this.deps.post({ type: 'error', get message() { return tr("network: mensagem inválida do host"); } });
      }
    };
    // onclose follows onerror for a genuine connection failure and is the one
    // source of truth for retry scheduling (handleClose); this only surfaces
    // the failure for anything that only looks at 'disconnected'.
    socket.onerror = () => this.deps.post({ type: 'disconnected', get reason() { return tr("erro de conexão com o host"); } });
    socket.onclose = (ev) => {
      if (this.intentionalClose) return;
      this.clearTimers();
      this.handleClose(ev.code, ev.reason);
    };
  }

  private handleClose(code: number, reason: string): void {
    const url = this.url;
    const maxAttempts = this.deps.maxAttempts ?? MAX_ATTEMPTS;
    if (!url || isTerminalClose(code, reason) || this.attempt >= maxAttempts) {
      this.deps.post({ type: 'disconnected', reason: reasonCopy(reason), retrying: false });
      return;
    }
    const backoff = this.deps.backoff ?? defaultBackoffMs;
    const delay = backoff(this.attempt);
    this.attempt += 1;
    this.deps.post({
      type: 'disconnected',
      reason: reasonCopy(reason),
      retrying: true,
      attempt: this.attempt,
      nextAttemptInMs: delay,
    });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect(url);
    }, delay);
  }

  private startHeartbeat(): void {
    const heartbeatMs = this.deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    if (heartbeatMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== this.socket.OPEN) return;
      try {
        this.socket.send('ping');
      } catch {
        return;
      }
      const pongTimeoutMs = this.deps.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
      this.pongTimer = setTimeout(() => {
        // No pong in time: the socket is half-open. Force-close so onclose's
        // retry logic takes over instead of silently sitting on a dead connection.
        this.socket?.close();
      }, pongTimeoutMs);
    }, heartbeatMs);
  }
}
