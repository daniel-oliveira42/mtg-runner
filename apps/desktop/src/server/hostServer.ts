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
import type { Action, Seat } from '@mtg-runner/engine';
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

function seatFromUrl(url: string | undefined, seatCount: number): Seat | null {
  if (!url) return null;
  const raw = new URL(url, 'http://localhost').searchParams.get('seat');
  if (raw === null) return null;
  const seat = Number(raw);
  return Number.isInteger(seat) && seat >= 0 && seat < seatCount ? (seat as Seat) : null;
}

export function createHostServer(host: Host, opts: HostServerOptions): Promise<HostServerHandle> {
  const taken = new Set<Seat>();

  return new Promise((resolve) => {
    const wss = new WebSocketServer({ port: opts.port }, () => {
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

    wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
      const seat = seatFromUrl(req.url, opts.seatCount);
      if (seat === null || taken.has(seat)) {
        socket.close(4000, seat === null ? 'invalid or missing seat' : 'seat already taken');
        return;
      }

      taken.add(seat);
      host.connect(seat, (message) => socket.send(JSON.stringify(message)));

      socket.on('message', (raw) => {
        void (async () => {
          let action: Action;
          try {
            action = JSON.parse(raw.toString()) as Action;
          } catch {
            socket.send(JSON.stringify({ type: 'error', message: 'invalid JSON' }));
            return;
          }
          // The identity check: a socket may only ever act as the seat it connected as.
          if (action.seat !== seat) {
            socket.send(JSON.stringify({ type: 'error', message: 'not your seat' }));
            return;
          }
          await host.submit(action);
        })();
      });

      socket.on('close', () => {
        taken.delete(seat);
        host.disconnect(seat);
      });
    });
  });
}
