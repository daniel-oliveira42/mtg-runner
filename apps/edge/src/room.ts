/**
 * One Durable Object = one online table (ADR-043). Hibernation WebSockets keep
 * clients connected while the isolate sleeps between EDH priority windows;
 * GameState is snapshotted to SQLite storage after every drive so eviction is safe.
 *
 * I2: create opens a waiting room (no Host yet). Humans claim seats with a
 * heartbeat; `POST /start` fills the rest with LinearBots and then createGame.
 */
import { LinearBot } from '@mtg-runner/ai';
import type { Action, PlayerController, Seat } from '@mtg-runner/engine';
import {
  Host,
  parsePolicy,
  type FromWorker,
  type HostSnapshot,
  type YieldPolicyWire,
} from '@mtg-runner/host';
import { bundleCatalog, isBundleIndex, labelsFromPicks, roomConfig } from './bundles';
import {
  autoClaim,
  dropSeat,
  occupancyOf,
  occupiedSeats,
  planStart,
  tryClaimOrRefresh,
  type RoomPhase,
} from './lobby';
import { edgeLog } from './log';
import { ROOM_TTL_MS } from './ttl';

export interface RoomMeta {
  tokens: Record<string, string>;
  botSeats: Seat[];
  seed: number;
  createdAt: number;
  lastActiveAt: number;
  lobbyToken: string;
  phase: RoomPhase;
  lastSeen: Record<string, number>;
  /** lobby seat → index into bundleCatalog() (lobby phase); remapped to game seats after start */
  deckPicks: Record<string, number>;
  /** lobby seat → dense game seat, set at start */
  seatMap?: Record<string, number>;
  playerCount?: number;
}

interface SeatAttachment {
  seat: Seat;
}

function roomIdOf(ctx: DurableObjectState): string {
  return ctx.id.toString();
}

function actionTypeOf(msg: unknown): string | undefined {
  if (msg && typeof msg === 'object' && 'type' in msg && typeof (msg as { type: unknown }).type === 'string') {
    return (msg as { type: string }).type;
  }
  return undefined;
}

function isYieldOptions(msg: unknown): msg is { type: 'options'; policy: YieldPolicyWire } {
  return !!msg && typeof msg === 'object' && (msg as { type?: string }).type === 'options' && 'policy' in msg;
}

function randomToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export class Room implements DurableObject {
  private host: Host | null = null;
  private meta: RoomMeta | null = null;
  private live = false;

  constructor(
    private readonly ctx: DurableObjectState,
    _env: Env,
  ) {
    this.ctx.blockConcurrencyWhile(async () => {
      this.meta = (await this.ctx.storage.get<RoomMeta>('meta')) ?? null;
      if (this.meta) {
        this.meta.phase = this.meta.phase ?? 'playing';
        this.meta.lobbyToken = this.meta.lobbyToken ?? '';
        this.meta.lastSeen = this.meta.lastSeen ?? {};
        this.meta.deckPicks = this.meta.deckPicks ?? {};
      }
      const snap = await this.ctx.storage.get<HostSnapshot>('host');
      if (this.meta?.phase === 'playing' && snap) {
        this.host = this.buildHost(this.meta.botSeats);
        this.host.restore(snap);
      }
    });
  }

  private buildHost(botSeats: Seat[]): Host {
    const bots = new Map<Seat, PlayerController>(botSeats.map((seat) => [seat, new LinearBot(seat)]));
    return new Host({ bots });
  }

  private reattachSinks(): void {
    if (!this.host || !this.meta) return;
    const n = this.meta.playerCount ?? 4;
    for (let seat = 0; seat < n; seat++) this.host.disconnect(seat as Seat);
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SeatAttachment | null;
      if (!att || typeof att.seat !== 'number') continue;
      const seat = att.seat;
      this.host.connect(seat, (message: FromWorker) => {
        try {
          ws.send(JSON.stringify(message));
        } catch {
          /* socket already closing */
        }
      });
    }
    this.live = true;
  }

  private ensureLive(): void {
    if (this.live || !this.host) return;
    this.reattachSinks();
  }

  private async persist(): Promise<void> {
    if (!this.meta) return;
    if (this.host) {
      const snap = this.host.snapshot();
      if (snap) await this.ctx.storage.put('host', snap);
    }
    this.meta.lastActiveAt = Date.now();
    await this.ctx.storage.put('meta', this.meta);
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
  }

  private lobbyPayload(now = Date.now()) {
    if (!this.meta) return null;
    return {
      phase: this.meta.phase,
      seed: this.meta.seed,
      labels: labelsFromPicks(this.meta.deckPicks),
      botSeats: this.meta.botSeats,
      occupancy: occupancyOf(this.meta.lastSeen, now),
      catalog: bundleCatalog(),
      deckPicks: this.meta.deckPicks,
      seatMap: this.meta.seatMap ?? null,
      playerCount: this.meta.playerCount ?? null,
    };
  }

  async alarm(): Promise<void> {
    const meta = this.meta ?? (await this.ctx.storage.get<RoomMeta>('meta'));
    if (!meta) {
      await this.ctx.storage.deleteAll();
      return;
    }
    if (Date.now() - meta.lastActiveAt >= ROOM_TTL_MS) {
      edgeLog('room.expired', { roomId: roomIdOf(this.ctx), phase: meta.phase });
      for (const ws of this.ctx.getWebSockets()) ws.close(1001, 'room expired');
      await this.ctx.storage.deleteAll();
      this.host = null;
      this.meta = null;
      this.live = false;
    } else {
      await this.ctx.storage.setAlarm(meta.lastActiveAt + ROOM_TTL_MS);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/init') {
      if (this.meta) return Response.json({ error: 'room already exists' }, { status: 409 });
      let body: { seed?: number } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        /* defaults */
      }
      const seed = Number.isFinite(body.seed) ? Number(body.seed) : (crypto.getRandomValues(new Uint32Array(1))[0]! >>> 0);
      const tokens: Record<string, string> = {};
      for (let seat = 0; seat < 4; seat++) tokens[String(seat)] = randomToken();
      const now = Date.now();
      this.meta = {
        tokens,
        botSeats: [],
        seed,
        createdAt: now,
        lastActiveAt: now,
        lobbyToken: randomToken(),
        phase: 'lobby',
        lastSeen: {},
        deckPicks: {},
      };
      await this.persist();
      edgeLog('room.init', { roomId: roomIdOf(this.ctx), seed, phase: this.meta.phase });
      return Response.json({
        seed,
        lobbyToken: this.meta.lobbyToken,
        phase: this.meta.phase,
        labels: labelsFromPicks({}),
        botSeats: [],
        catalog: bundleCatalog(),
        seats: Object.entries(tokens).map(([seat, token]) => ({
          seat: Number(seat),
          token,
        })),
      });
    }

    if (request.method === 'GET' && (url.pathname === '/lobby' || url.pathname === '/meta')) {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      const lobby = url.searchParams.get('lobby') ?? '';
      if (!timingSafeEqual(lobby, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      const now = Date.now();
      const seatRaw = url.searchParams.get('seat');
      const token = url.searchParams.get('token') ?? '';
      if (seatRaw !== null && this.meta.phase === 'lobby') {
        const seat = Number(seatRaw);
        const expected = this.meta.tokens[String(seat)];
        if (expected && timingSafeEqual(token, expected)) {
          const result = tryClaimOrRefresh(this.meta.phase, this.meta.lastSeen, seat, now, true);
          if (result.ok) {
            this.meta.lastSeen = result.lastSeen;
            this.meta.lastActiveAt = now;
            await this.ctx.storage.put('meta', this.meta);
          }
        }
      }
      return Response.json(this.lobbyPayload(now));
    }

    if (request.method === 'POST' && url.pathname === '/claim') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: { lobbyToken?: string; seat?: number; prefer?: number; token?: string; deckIndex?: number } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 });
      }
      if (!body.lobbyToken || !timingSafeEqual(body.lobbyToken, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      const now = Date.now();
      // Refresh if the client already holds a seat token (any seat).
      let refreshSeat: number | undefined;
      if (body.token) {
        for (const [s, tok] of Object.entries(this.meta.tokens)) {
          if (timingSafeEqual(body.token, tok)) {
            refreshSeat = Number(s);
            break;
          }
        }
      }
      const result =
        refreshSeat !== undefined && (body.seat === undefined || body.seat === refreshSeat)
          ? autoClaim(this.meta.phase, this.meta.lastSeen, now, { seat: refreshSeat, refresh: true })
          : autoClaim(this.meta.phase, this.meta.lastSeen, now, {
              seat: body.seat,
              prefer: body.prefer,
            });
      if (!result.ok) {
        const status =
          result.error === 'started' || result.error === 'taken' || result.error === 'full' ? 409 : 400;
        return Response.json({ error: result.error }, { status });
      }
      // Moving seats: apply the new claim first, then drop the old seat
      // (autoClaim spreads lastSeen and would otherwise revive the delete).
      this.meta.lastSeen = result.lastSeen;
      if (refreshSeat !== undefined && refreshSeat !== result.seat) {
        this.meta.lastSeen = dropSeat(this.meta.lastSeen, refreshSeat);
        delete this.meta.deckPicks[String(refreshSeat)];
      }
      if (isBundleIndex(body.deckIndex)) {
        this.meta.deckPicks[String(result.seat)] = body.deckIndex;
      }
      await this.persist();
      edgeLog('room.claim', { roomId: roomIdOf(this.ctx), seat: result.seat, phase: this.meta.phase });
      return Response.json({
        seat: result.seat,
        token: this.meta.tokens[String(result.seat)],
        phase: this.meta.phase,
        deckIndex: this.meta.deckPicks[String(result.seat)] ?? null,
      });
    }

    if (request.method === 'POST' && url.pathname === '/start') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: { lobbyToken?: string; botCount?: number } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 });
      }
      if (!body.lobbyToken || !timingSafeEqual(body.lobbyToken, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      if (this.meta.phase === 'playing') {
        return Response.json(this.lobbyPayload(), { status: 200 });
      }
      const now = Date.now();
      const occupied = occupiedSeats(this.meta.lastSeen, now);
      const empty = 4 - occupied.length;
      const botCount = body.botCount === undefined ? empty : Number(body.botCount);
      const plan = planStart(occupied, botCount);
      if (!plan.ok) {
        const message =
          plan.error === 'need-two'
            ? 'need at least two players (humans + bots)'
            : plan.error === 'need-human'
              ? 'need at least one occupied seat'
              : 'invalid botCount';
        return Response.json({ error: message }, { status: 400 });
      }

      const tokens: Record<string, string> = {};
      const deckByGame: Record<string, number> = {};
      for (const lobbySeat of occupied) {
        const gameSeat = plan.seatMap[String(lobbySeat)]!;
        const tok = this.meta.tokens[String(lobbySeat)];
        if (tok) tokens[String(gameSeat)] = tok;
        const pick = this.meta.deckPicks[String(lobbySeat)];
        if (isBundleIndex(pick)) deckByGame[String(gameSeat)] = pick;
      }

      this.meta.botSeats = plan.botGameSeats;
      this.meta.tokens = tokens;
      this.meta.seatMap = plan.seatMap;
      this.meta.playerCount = plan.playerCount;
      this.meta.deckPicks = deckByGame;
      this.meta.phase = 'playing';
      this.host = this.buildHost(plan.botGameSeats);
      await this.host.create(roomConfig(this.meta.seed, plan.playerCount, plan.botGameSeats, deckByGame));
      await this.persist();
      edgeLog('room.start', {
        roomId: roomIdOf(this.ctx),
        phase: this.meta.phase,
        playerCount: plan.playerCount,
        botCount: plan.botGameSeats.length,
      });
      return Response.json(this.lobbyPayload(now));
    }

    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      if (!this.meta) return new Response('no room', { status: 404 });
      if ((this.meta.phase ?? 'playing') !== 'playing' || !this.host) {
        return new Response('not started', { status: 409 });
      }
      const seatRaw = url.searchParams.get('seat');
      const token = url.searchParams.get('token') ?? '';
      const seat = Number(seatRaw);
      const maxSeat = (this.meta.playerCount ?? 4) - 1;
      if (!Number.isInteger(seat) || seat < 0 || seat > maxSeat) {
        return new Response('invalid seat', { status: 400 });
      }
      const expected = this.meta.tokens[String(seat)];
      if (!expected || !timingSafeEqual(token, expected)) {
        return new Response('invalid token', { status: 403 });
      }
      if (this.meta.botSeats.includes(seat as Seat)) {
        return new Response('bot seat', { status: 403 });
      }
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as SeatAttachment | null;
        if (att?.seat === seat) {
          return new Response('seat already taken', { status: 409 });
        }
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ seat } satisfies SeatAttachment);
      this.ensureLive();
      this.host.connect(seat as Seat, (message: FromWorker) => {
        try {
          server.send(JSON.stringify(message));
        } catch {
          /* closing */
        }
      });
      this.meta.lastActiveAt = Date.now();
      await this.ctx.storage.put('meta', this.meta);
      edgeLog('room.ws.open', { roomId: roomIdOf(this.ctx), seat });
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.ensureLive();
    if (!this.host || !this.meta) {
      ws.close(1011, 'no room');
      return;
    }
    const att = ws.deserializeAttachment() as SeatAttachment | null;
    if (!att) {
      ws.close(4000, 'no seat');
      return;
    }
    const seat = att.seat;
    let msg: unknown;
    try {
      msg = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
    } catch {
      edgeLog('room.ws.bad-json', { roomId: roomIdOf(this.ctx), seat });
      ws.send(JSON.stringify({ type: 'error', message: 'invalid JSON' }));
      return;
    }
    if (isYieldOptions(msg)) {
      this.host.setPolicy(seat, parsePolicy(msg.policy));
      await this.host.resume();
      await this.persist();
      return;
    }
    const action = msg as Action;
    if (action.seat !== seat) {
      ws.send(JSON.stringify({ type: 'error', message: 'not your seat' }));
      return;
    }
    edgeLog('room.action', { roomId: roomIdOf(this.ctx), seat, actionType: actionTypeOf(action) });
    await this.host.submit(action);
    await this.persist();
  }

  async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    const att = ws.deserializeAttachment() as SeatAttachment | null;
    if (att) edgeLog('room.ws.close', { roomId: roomIdOf(this.ctx), seat: att.seat });
    if (att && this.host) this.host.disconnect(att.seat);
    this.live = false;
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const att = ws.deserializeAttachment() as SeatAttachment | null;
    if (att && this.host) this.host.disconnect(att.seat);
    this.live = false;
  }
}

export interface Env {
  ROOMS: DurableObjectNamespace;
  LIMITER: DurableObjectNamespace;
  /** Comma-separated SPA origins allowed for credentialed CORS (Pages + local Vite). */
  CORS_ORIGINS?: string;
  /** Pages Function shared secret (`X-Mesao-Proxy-Secret`). */
  EDGE_PROXY_SECRET?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
