/**
 * The real listener for Host (../game/host.ts) — the piece that actually
 * accepts connections. A browser/webview can only be a WebSocket *client*,
 * never a server, so this runs as a plain Node process (`pnpm host`, see
 * scripts/host.ts at the repo root) instead of inside the Tauri app. No Rust,
 * no Tauri plugin: `Host`/`protocol.ts` are already transport-agnostic, this
 * is just a `Sink` that happens to be a real socket (V1.2, ADR-021, passo 2).
 *
 * Seat assignment here is deliberately dumb: the connecting URL says which
 * seat it wants (`?seat=<n>`). Real lobby UX — picking/offering seats, bots
 * filling empty ones — is passo 3, not this one.
 */
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import { LinearBot } from '@mtg-runner/ai';
import type { Action, Seat } from '@mtg-runner/engine';
import { isAwayAct, isRestart, isRewind, parsePolicy, type YieldPolicyWire } from '@mtg-runner/host';
import type { Host } from '../game/host';

export interface HostServerOptions {
  /** 0 lets the OS pick a free port — the resolved handle reports which one. */
  port: number;
  seatCount: number;
}

export interface HostServerHandle {
  readonly port: number;
  close(): Promise<void>;
}

function isYieldOptions(msg: unknown): msg is { type: 'options'; policy: YieldPolicyWire } {
  return !!msg && typeof msg === 'object' && (msg as { type?: string }).type === 'options' && 'policy' in msg;
}

function seatFromUrl(url: string | undefined, seatCount: number): Seat | null {
  if (!url) return null;
  const raw = new URL(url, 'http://localhost').searchParams.get('seat');
  if (raw === null) return null;
  const seat = Number(raw);
  return Number.isInteger(seat) && seat >= 0 && seat < seatCount ? (seat as Seat) : null;
}

export function createHostServer(host: Host, opts: HostServerOptions): Promise<HostServerHandle> {
  const bySeat = new Map<Seat, WebSocket>();

  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: opts.port }, () => {
      // Bind succeeded — a later runtime error is no longer this promise's
      // concern (rejecting an already-settled promise is a harmless no-op).
      wss.off('error', reject);
      const address = wss.address();
      const port = typeof address === 'object' && address ? address.port : opts.port;
      resolve({
        port,
        // wss.close() alone only stops accepting new connections — it leaves
        // already-open clients hanging (they'd wait out a TCP timeout instead of
        // finding out the host is gone). Tell them explicitly.
        close: () =>
          new Promise((r) => {
            for (const client of wss.clients) client.close(1001, 'host encerrado');
            wss.close(() => r());
          }),
      });
    });
    // Otherwise a bind failure (e.g. the port is still held from a just-killed
    // process, EADDRINUSE) leaves this promise hanging forever — worse, Node
    // throws on an unhandled 'error' event, crashing the process instead of
    // just failing the connection attempt.
    wss.once('error', reject);

    wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
      const seat = seatFromUrl(req.url, opts.seatCount);
      if (seat === null) {
        socket.close(4000, 'invalid or missing seat');
        return;
      }

      // Displace, don't reject: a reconnecting client (host restart, flaky network)
      // races its own stale socket's close event. `4409` is terminal on the client
      // (I4, ADR-048), so the loser doesn't retry and re-displace back.
      const stale = bySeat.get(seat);
      bySeat.set(seat, socket);
      host.connect(seat, (message) => socket.send(JSON.stringify(message)));
      if (stale) stale.close(4409, 'replaced');

      socket.on('message', (raw: { toString(): string }) => {
        void (async () => {
          const text = raw.toString();
          if (text === 'ping') {
            socket.send('pong');
            return;
          }
          let msg: unknown;
          try {
            msg = JSON.parse(text);
          } catch {
            socket.send(JSON.stringify({ type: 'error', message: 'invalid JSON' }));
            return;
          }
          if (isYieldOptions(msg)) {
            host.setPolicy(seat, parsePolicy(msg.policy));
            await host.resume();
            return;
          }
          if (isAwayAct(msg)) {
            if (msg.op === 'bot') {
              await host.awayAct(seat, msg.seat as Seat, 'bot', new LinearBot(msg.seat as Seat));
            } else {
              await host.awayAct(seat, msg.seat as Seat, msg.op);
            }
            return;
          }
          if (isRewind(msg)) {
            // seat is the connection's, same identity rule as a submitted Action below
            await host.rewind(seat, msg.to);
            return;
          }
          if (isRestart(msg)) {
            await host.restart(seat);
            return;
          }
          const action = msg as Action;
          // The identity check: a socket may only ever act as the seat it connected as.
          if (action.seat !== seat) {
            socket.send(JSON.stringify({ type: 'error', message: 'not your seat' }));
            return;
          }
          await host.submit(action);
        })();
      });

      socket.on('close', () => {
        // Only the socket CURRENTLY holding the seat may drop it — a displaced
        // socket's belated close must not clobber the replacement that displaced it.
        if (bySeat.get(seat) !== socket) return;
        bySeat.delete(seat);
        host.disconnect(seat);
      });
    });
  });
}
