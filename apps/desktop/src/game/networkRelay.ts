/**
 * The browser side of V1.2's transport (ADR-021): relays ToWorker/FromWorker
 * over a real WebSocket instead of running a local Host (see
 * apps/desktop/src/server/hostServer.ts, the listening side, for why that
 * has to be a separate Node process). useTable.ts doesn't need to know which
 * Worker it's talking to — both speak the same protocol.ts messages.
 *
 * Lives outside network.worker.ts on purpose, same reasoning as drive.ts and
 * host.ts: no `self`, no postMessage, testable with a plain in-memory `post`
 * and a real WebSocket against a real hostServer.
 *
 * A connection is bound to exactly one seat for its whole lifetime — decided
 * by the URL's `?seat=` at connect time, server-side (hostServer.ts). The
 * host owns the game, the bots, and what each seat may see, so `create`,
 * `setViewer` and `bots` don't apply to a network client. `options` is the
 * seat's own yield policy and is forwarded (the host applies it to `?seat=`).
 */
import type { FromWorker, ToWorker } from './protocol';

export interface NetworkRelayDeps {
  post: (message: FromWorker) => void;
  /** injectable for tests; defaults to the ambient WebSocket (browser global or Node's built-in client) */
  WebSocketCtor?: typeof WebSocket;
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

  constructor(private readonly deps: NetworkRelayDeps) {}

  handle(m: ToWorker): void {
    switch (m.type) {
      case 'connect':
        this.connect(m.url);
        return;
      case 'apply':
        // Guard against a dead-but-not-yet-nulled socket: send() on a CLOSING/CLOSED
        // socket throws in both browser WebSocket and Node's `ws` client. onclose/
        // onerror already told the UI we're disconnected, so just drop it here.
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m.action));
        return;
      case 'options':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'awayAct':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'rewind':
        if (this.socket && this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
        return;
      case 'restart':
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
    this.socket?.close();
    this.socket = null;
  }

  private connect(url: string): void {
    this.intentionalClose = true; // superseding whatever connection (if any) came before
    this.socket?.close();

    this.intentionalClose = false;
    const Ctor = this.deps.WebSocketCtor ?? WebSocket;
    const socket = new Ctor(url);
    this.socket = socket;

    socket.onmessage = (ev) => {
      try {
        this.deps.post(JSON.parse(ev.data.toString()) as FromWorker);
      } catch {
        this.deps.post({ type: 'error', message: 'network: mensagem inválida do host' });
      }
    };
    socket.onerror = () => this.deps.post({ type: 'disconnected', reason: 'erro de conexão com o host' });
    socket.onclose = (ev) => {
      if (!this.intentionalClose) this.deps.post({ type: 'disconnected', reason: ev.reason || `código ${ev.code}` });
    };
  }
}
