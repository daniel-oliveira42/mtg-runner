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
 * `setViewer`, `bots` and `options` don't apply to a network client at all.
 */
import type { FromWorker, ToWorker } from './protocol';

export interface NetworkRelayDeps {
  post: (message: FromWorker) => void;
  /** injectable for tests; defaults to the ambient WebSocket (browser global or Node's built-in client) */
  WebSocketCtor?: typeof WebSocket;
}

export class NetworkRelay {
  private socket: WebSocket | null = null;

  constructor(private readonly deps: NetworkRelayDeps) {}

  handle(m: ToWorker): void {
    switch (m.type) {
      case 'connect':
        this.connect(m.url);
        return;
      case 'apply':
        this.socket?.send(JSON.stringify(m.action));
        return;
      case 'create':
      case 'setViewer':
      case 'bots':
      case 'options':
        return;
    }
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }

  private connect(url: string): void {
    this.socket?.close();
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
    socket.onerror = () => this.deps.post({ type: 'error', message: 'network: erro de conexão com o host' });
    socket.onclose = (ev) => {
      if (!ev.wasClean) this.deps.post({ type: 'error', message: `network: conexão perdida (${ev.reason || ev.code})` });
    };
  }
}
