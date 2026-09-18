/**
 * One Durable Object = one online table (ADR-043). Hibernation WebSockets keep
 * clients connected while the isolate sleeps between EDH priority windows;
 * GameState is snapshotted to SQLite storage after every drive so eviction is safe.
 *
 * I2: create opens a waiting room (no Host yet). Humans claim a fixed seat and
 * keep a lobby WebSocket for presence + push; `POST /start` fills the rest with
 * LinearBots and then createGame.
 */
import { LinearBot } from '@mtg-runner/ai';
import type { Action, PlayerController, Seat, StartingPlayerRule } from '@mtg-runner/engine';
import {
  Host,
  isAwayAct,
  isRestart,
  isRewind,
  parsePolicy,
  type FromWorker,
  type HostSnapshot,
  type YieldPolicyWire,
} from '@mtg-runner/host';
import { bundleCatalog, customArtPayload, isBundleIndex, labelsFromPicks, roomConfig, type DeckBundle } from './bundles';
import { resolveDecklist } from './decklist';
import {
  autoClaim,
  dropSeat,
  LOBBY_GRACE_MS,
  nextAlarmAt,
  occupancyOf,
  occupiedSeats,
  planStart,
  seatsPastGrace,
  type RoomPhase,
} from './lobby';
import { edgeLog } from './log';
import { gameSocketsFor, otherHoldsSeat, readAttachment, type SeatAttachment } from './sockets';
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
  /** lobby seat → drop-at timestamp after lobby WS close (reconnect grace) */
  lobbyGrace?: Record<string, number>;
  /** lobby seat → index into bundleCatalog() (lobby phase); remapped to game seats after start */
  deckPicks: Record<string, number>;
  /** lobby seat → pasted decklist resolved against D1 (ADR-054); remapped to game seats after start; mutually exclusive with deckPicks for the same seat */
  customDecks: Record<string, DeckBundle>;
  /** lobby seat → dense game seat, set at start */
  seatMap?: Record<string, number>;
  playerCount?: number;
  /** ADR-051: how the first player is decided; unset (old room, or client that never sent it) keeps seat 0 */
  firstPlayer?: StartingPlayerRule;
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
    private readonly env: Env,
  ) {
    // Client heartbeat (I4, ADR-050): the platform answers 'ping' with 'pong'
    // without waking the isolate, so a half-open socket can be detected — and the
    // isolate re-evicted for cost — without ever leaving hibernation. Deliberately
    // doesn't touch lastActiveAt, so an idle-but-connected room still expires by TTL.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.ctx.blockConcurrencyWhile(async () => {
      this.meta = (await this.ctx.storage.get<RoomMeta>('meta')) ?? null;
      if (this.meta) {
        this.meta.phase = this.meta.phase ?? 'playing';
        this.meta.lobbyToken = this.meta.lobbyToken ?? '';
        this.meta.lastSeen = this.meta.lastSeen ?? {};
        this.meta.deckPicks = this.meta.deckPicks ?? {};
        this.meta.customDecks = this.meta.customDecks ?? {};
        this.meta.lobbyGrace = this.meta.lobbyGrace ?? {};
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

  private liveLobbySeats(): Set<Seat> {
    const seats = new Set<Seat>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = readAttachment(ws);
      if (att?.kind === 'lobby') seats.add(att.seat);
    }
    return seats;
  }

  private hasLobbyWs(seat: Seat): boolean {
    for (const ws of this.ctx.getWebSockets()) {
      const att = readAttachment(ws);
      if (att?.kind === 'lobby' && att.seat === seat) return true;
    }
    return false;
  }

  private broadcastLobby(): void {
    const payload = this.lobbyPayload();
    if (!payload) return;
    const msg = JSON.stringify({ type: 'lobby', ...payload });
    for (const ws of this.ctx.getWebSockets()) {
      const att = readAttachment(ws);
      if (att?.kind !== 'lobby') continue;
      try {
        ws.send(msg);
      } catch {
        /* closing */
      }
    }
  }

  private reattachSinks(): void {
    if (!this.host || !this.meta) return;
    const n = this.meta.playerCount ?? 4;
    for (let seat = 0; seat < n; seat++) this.host.disconnect(seat as Seat, { silent: true });
    for (const ws of this.ctx.getWebSockets()) {
      const att = readAttachment(ws);
      if (!att || att.kind !== 'game') continue;
      const seat = att.seat;
      this.host.connect(
        seat,
        (message: FromWorker) => {
          try {
            ws.send(JSON.stringify(message));
          } catch {
            /* socket already closing */
          }
        },
        { silent: true },
      );
    }
    this.live = true;
    this.host.broadcastPresence();
  }

  private ensureLive(): void {
    if (this.live || !this.host) return;
    this.reattachSinks();
  }

  private async scheduleNextAlarm(): Promise<void> {
    if (!this.meta) return;
    await this.ctx.storage.setAlarm(
      nextAlarmAt(this.meta.lastActiveAt, this.meta.lobbyGrace, ROOM_TTL_MS),
    );
  }

  private async persist(): Promise<void> {
    if (!this.meta) return;
    if (this.host) {
      const snap = this.host.snapshot();
      if (snap) await this.ctx.storage.put('host', snap);
    }
    this.meta.lastActiveAt = Date.now();
    await this.ctx.storage.put('meta', this.meta);
    await this.scheduleNextAlarm();
  }

  private lobbyPayload(now = Date.now()) {
    if (!this.meta) return null;
    return {
      phase: this.meta.phase,
      seed: this.meta.seed,
      labels: labelsFromPicks(this.meta.deckPicks, this.meta.customDecks),
      botSeats: this.meta.botSeats,
      occupancy: occupancyOf(this.meta.lastSeen, now, this.liveLobbySeats()),
      catalog: bundleCatalog(),
      deckPicks: this.meta.deckPicks,
      // Name/stats only — the client doesn't need the full CardDefinition[]/art
      // just to show what a seat resolved, and def art art/scripts can be large.
      customDecks: Object.fromEntries(
        Object.entries(this.meta.customDecks).map(([seat, d]) => [seat, { name: d.name, stats: d.stats }]),
      ),
      seatMap: this.meta.seatMap ?? null,
      playerCount: this.meta.playerCount ?? null,
    };
  }

  private async applyExpiredGraces(now = Date.now()): Promise<boolean> {
    if (!this.meta || this.meta.phase !== 'lobby') return false;
    const grace = this.meta.lobbyGrace ?? {};
    const expired = seatsPastGrace(grace, now, this.liveLobbySeats());
    if (expired.length === 0) {
      // Clear grace entries for seats that reconnected
      let cleaned = false;
      for (const key of Object.keys(grace)) {
        if (this.hasLobbyWs(Number(key) as Seat)) {
          delete grace[key];
          cleaned = true;
        }
      }
      if (cleaned) {
        this.meta.lobbyGrace = grace;
        await this.ctx.storage.put('meta', this.meta);
        await this.scheduleNextAlarm();
      }
      return false;
    }
    for (const seat of expired) {
      this.meta.lastSeen = dropSeat(this.meta.lastSeen, seat);
      delete this.meta.deckPicks[String(seat)];
      delete this.meta.customDecks[String(seat)];
      this.meta.tokens[String(seat)] = randomToken();
      delete grace[String(seat)];
      edgeLog('room.lobby.drop', { roomId: roomIdOf(this.ctx), seat });
    }
    this.meta.lobbyGrace = grace;
    await this.persist();
    this.broadcastLobby();
    return true;
  }

  async alarm(): Promise<void> {
    const meta = this.meta ?? (await this.ctx.storage.get<RoomMeta>('meta'));
    if (!meta) {
      await this.ctx.storage.deleteAll();
      return;
    }
    this.meta = meta;
    this.meta.lobbyGrace = this.meta.lobbyGrace ?? {};

    await this.applyExpiredGraces();

    if (!this.meta) return;
    if (Date.now() - this.meta.lastActiveAt >= ROOM_TTL_MS) {
      edgeLog('room.expired', { roomId: roomIdOf(this.ctx), phase: this.meta.phase });
      for (const ws of this.ctx.getWebSockets()) ws.close(1001, 'room expired');
      await this.ctx.storage.deleteAll();
      this.host = null;
      this.meta = null;
      this.live = false;
    } else {
      await this.scheduleNextAlarm();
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
        lobbyGrace: {},
        deckPicks: {},
        customDecks: {},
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
      // Read-only — presence is lobby WebSocket, not GET heartbeat.
      return Response.json(this.lobbyPayload());
    }

    /**
     * Art for the pasted decks at this table (ADR-055). The client ships the
     * catalog bundles itself, so only a pasted list has art it cannot know —
     * without this a pasted deck plays as blank cards. Read-only, and open to
     * either credential the client already holds: the lobby token in the
     * waiting room, the seat token once it is at the table.
     */
    if (request.method === 'GET' && url.pathname === '/art') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      const lobby = url.searchParams.get('lobby') ?? '';
      const token = url.searchParams.get('token') ?? '';
      const seatToken = this.meta.tokens[String(Number(url.searchParams.get('seat')))];
      const allowed =
        (lobby && timingSafeEqual(lobby, this.meta.lobbyToken)) || (token && seatToken && timingSafeEqual(token, seatToken));
      if (!allowed) return Response.json({ error: 'invalid token' }, { status: 403 });
      return Response.json(customArtPayload(this.meta.customDecks));
    }

    if (request.method === 'POST' && url.pathname === '/claim') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: {
        lobbyToken?: string;
        seat?: number;
        prefer?: number;
        token?: string;
        deckIndex?: number;
        /** ADR-054: pasted decklist text, resolved against D1 — mutually exclusive with deckIndex */
        decklistText?: string;
      } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 });
      }
      if (!body.lobbyToken || !timingSafeEqual(body.lobbyToken, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      const now = Date.now();
      const live = this.liveLobbySeats();
      // Refresh if the client already holds a seat token (seat is fixed).
      let refreshSeat: number | undefined;
      if (body.token) {
        for (const [s, tok] of Object.entries(this.meta.tokens)) {
          if (timingSafeEqual(body.token, tok)) {
            refreshSeat = Number(s);
            break;
          }
        }
      }
      if (refreshSeat !== undefined && body.seat !== undefined && body.seat !== refreshSeat) {
        return Response.json({ error: 'fixed-seat' }, { status: 409 });
      }
      const result =
        refreshSeat !== undefined
          ? autoClaim(this.meta.phase, this.meta.lastSeen, now, { seat: refreshSeat, refresh: true }, undefined, live)
          : autoClaim(
              this.meta.phase,
              this.meta.lastSeen,
              now,
              { seat: body.seat, prefer: body.prefer },
              undefined,
              live,
            );
      if (!result.ok) {
        const status =
          result.error === 'started' ||
          result.error === 'taken' ||
          result.error === 'full' ||
          result.error === 'fixed-seat'
            ? 409
            : 400;
        return Response.json({ error: result.error }, { status });
      }
      this.meta.lastSeen = result.lastSeen;
      if (this.meta.lobbyGrace) delete this.meta.lobbyGrace[String(result.seat)];

      // ADR-054: a pasted decklist wins over a bundle index for the same call
      // (the UI only ever sends one or the other). Resolution failure leaves
      // the seat claim intact — "a pessoa continua sentada, só não tem deck
      // ainda" — same as any other invalid action not touching prior state.
      let deckError: { error: string; missing?: string[] } | null = null;
      const seatKey = String(result.seat);
      if (typeof body.decklistText === 'string' && body.decklistText.trim()) {
        const resolved = await resolveDecklist(this.env.CARDS_DB, body.decklistText);
        if (resolved.ok) {
          this.meta.customDecks[seatKey] = resolved.deck;
          delete this.meta.deckPicks[seatKey];
        } else {
          deckError = resolved.error === 'missing' ? { error: resolved.error, missing: resolved.missing } : { error: resolved.error };
        }
      } else if (isBundleIndex(body.deckIndex)) {
        this.meta.deckPicks[seatKey] = body.deckIndex;
        delete this.meta.customDecks[seatKey];
      }
      await this.persist();
      this.broadcastLobby();
      edgeLog('room.claim', { roomId: roomIdOf(this.ctx), seat: result.seat, phase: this.meta.phase });
      const custom = this.meta.customDecks[seatKey];
      const claimed = {
        seat: result.seat,
        token: this.meta.tokens[seatKey],
        phase: this.meta.phase,
        deckIndex: this.meta.deckPicks[seatKey] ?? null,
        customDeck: custom ? { name: custom.name, stats: custom.stats } : null,
      };
      if (deckError) return Response.json({ ...claimed, deckError }, { status: 422 });
      return Response.json(claimed);
    }

    if (request.method === 'POST' && url.pathname === '/start') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: { lobbyToken?: string; botCount?: number; firstPlayer?: string } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 });
      }
      if (!body.lobbyToken || !timingSafeEqual(body.lobbyToken, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      if (this.meta.phase === 'playing') {
        const payload = this.lobbyPayload();
        this.broadcastLobby();
        return Response.json(payload, { status: 200 });
      }
      // ADR-051: whoever presses "Começar" also picks this — same as botCount, no lobby-wide vote.
      if (body.firstPlayer !== undefined && body.firstPlayer !== 'd20' && body.firstPlayer !== 'random') {
        return Response.json({ error: 'invalid firstPlayer' }, { status: 400 });
      }
      const firstPlayer = body.firstPlayer as StartingPlayerRule | undefined;
      const now = Date.now();
      const occupied = occupiedSeats(this.meta.lastSeen, now, this.liveLobbySeats());
      const missingDecks = occupied.filter(
        (s) => !isBundleIndex(this.meta!.deckPicks[String(s)]) && !this.meta!.customDecks[String(s)],
      );
      if (missingDecks.length > 0) {
        return Response.json({ error: 'need-decks' }, { status: 400 });
      }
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
      const customByGame: Record<string, DeckBundle> = {};
      for (const lobbySeat of occupied) {
        const gameSeat = plan.seatMap[String(lobbySeat)]!;
        const tok = this.meta.tokens[String(lobbySeat)];
        if (tok) tokens[String(gameSeat)] = tok;
        const custom = this.meta.customDecks[String(lobbySeat)];
        if (custom) {
          customByGame[String(gameSeat)] = custom;
        } else {
          const pick = this.meta.deckPicks[String(lobbySeat)];
          if (isBundleIndex(pick)) deckByGame[String(gameSeat)] = pick;
        }
      }

      this.meta.botSeats = plan.botGameSeats;
      this.meta.tokens = tokens;
      this.meta.seatMap = plan.seatMap;
      this.meta.playerCount = plan.playerCount;
      this.meta.deckPicks = deckByGame;
      this.meta.customDecks = customByGame;
      this.meta.lobbyGrace = {};
      this.meta.phase = 'playing';
      this.meta.firstPlayer = firstPlayer;
      this.host = this.buildHost(plan.botGameSeats);
      await this.host.create(
        roomConfig(this.meta.seed, plan.playerCount, plan.botGameSeats, deckByGame, customByGame, firstPlayer),
      );
      await this.persist();
      this.broadcastLobby();
      // Lobby sockets are done — clients close and open game WS.
      for (const ws of this.ctx.getWebSockets()) {
        const att = readAttachment(ws);
        if (att?.kind === 'lobby') {
          try {
            ws.close(1000, 'started');
          } catch {
            /* ignore */
          }
        }
      }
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
      const seatRaw = url.searchParams.get('seat');
      const token = url.searchParams.get('token') ?? '';
      const seat = Number(seatRaw);

      if (this.meta.phase === 'lobby') {
        if (!Number.isInteger(seat) || seat < 0 || seat > 3) {
          return new Response('invalid seat', { status: 400 });
        }
        const expected = this.meta.tokens[String(seat)];
        if (!expected || !timingSafeEqual(token, expected)) {
          return new Response('invalid token', { status: 403 });
        }
        if (this.hasLobbyWs(seat as Seat)) {
          return new Response('seat already taken', { status: 409 });
        }

        const pair = new WebSocketPair();
        const client = pair[0];
        const server = pair[1];
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ kind: 'lobby', seat: seat as Seat } satisfies SeatAttachment);

        const now = Date.now();
        this.meta.lastSeen = { ...this.meta.lastSeen, [String(seat)]: now };
        if (this.meta.lobbyGrace) delete this.meta.lobbyGrace[String(seat)];
        this.meta.lastActiveAt = now;
        await this.ctx.storage.put('meta', this.meta);
        await this.scheduleNextAlarm();

        const payload = this.lobbyPayload(now);
        try {
          server.send(JSON.stringify({ type: 'lobby', ...payload }));
        } catch {
          /* ignore */
        }
        this.broadcastLobby();
        edgeLog('room.ws.open', { roomId: roomIdOf(this.ctx), seat, kind: 'lobby' });
        return new Response(null, { status: 101, webSocket: client });
      }

      if (!this.host) {
        return new Response('not started', { status: 409 });
      }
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
      // Displace, don't reject: a reconnecting client (deploy, flaky network) races
      // its own stale socket's close notification. Close the stale one(s) with a
      // code the client treats as terminal so it doesn't retry and re-displace us
      // back (I4, ADR-050) — closing here, before connect() below, means the new
      // sink always wins even if webSocketClose for the stale socket runs first.
      const stale = gameSocketsFor(this.ctx.getWebSockets(), seat as Seat);

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ kind: 'game', seat: seat as Seat } satisfies SeatAttachment);
      this.ensureLive();
      for (const old of stale) {
        try {
          old.close(4409, 'replaced');
        } catch {
          /* already closing */
        }
      }
      this.host.connect(seat as Seat, (message: FromWorker) => {
        try {
          server.send(JSON.stringify(message));
        } catch {
          /* closing */
        }
      });
      this.meta.lastActiveAt = Date.now();
      await this.ctx.storage.put('meta', this.meta);
      await this.scheduleNextAlarm();
      edgeLog('room.ws.open', { roomId: roomIdOf(this.ctx), seat, kind: 'game' });
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = readAttachment(ws);
    if (!att) {
      ws.close(4000, 'no seat');
      return;
    }
    // Fallback only — setWebSocketAutoResponse (constructor) answers 'ping' without
    // waking the isolate or reaching here; this covers the rare case a client's ping
    // arrives while the DO is already awake and the platform pair didn't intercept it.
    if (message === 'ping') {
      try {
        ws.send('pong');
      } catch {
        /* closing */
      }
      return;
    }
    if (att.kind === 'lobby') {
      // Lobby is push-only; claim/deck/start stay on HTTP.
      return;
    }
    this.ensureLive();
    if (!this.host || !this.meta) {
      ws.close(1011, 'no room');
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
    if (isAwayAct(msg)) {
      if (msg.op === 'bot') {
        await this.host.awayAct(seat, msg.seat as Seat, 'bot', new LinearBot(msg.seat as Seat));
        if (!this.meta.botSeats.includes(msg.seat as Seat)) {
          this.meta.botSeats = [...this.meta.botSeats, msg.seat as Seat];
        }
        this.meta.tokens[String(msg.seat)] = randomToken();
        edgeLog('room.away.bot', { roomId: roomIdOf(this.ctx), seat: msg.seat, actionType: 'bot' });
      } else {
        await this.host.awayAct(seat, msg.seat as Seat, msg.op);
        edgeLog('room.away', { roomId: roomIdOf(this.ctx), seat: msg.seat, actionType: msg.op });
      }
      await this.persist();
      return;
    }
    if (isRewind(msg)) {
      // rewind ring lives only in this DO's memory, not in HostSnapshot — a
      // hibernation between the spell and the rewind loses the ability to undo it
      await this.host.rewind(seat, msg.to);
      edgeLog('room.rewind', { roomId: roomIdOf(this.ctx), seat });
      await this.persist();
      return;
    }
    if (isRestart(msg)) {
      const n = this.meta.playerCount ?? 4;
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      this.meta.seed = buf[0]! % 1_000_000;
      await this.host.restart(
        seat,
        roomConfig(this.meta.seed, n, this.meta.botSeats, this.meta.deckPicks, this.meta.customDecks, this.meta.firstPlayer),
      );
      edgeLog('room.restart', { roomId: roomIdOf(this.ctx), seat, seed: this.meta.seed });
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
    const att = readAttachment(ws);
    if (!att) return;
    edgeLog('room.ws.close', { roomId: roomIdOf(this.ctx), seat: att.seat, kind: att.kind });
    if (att.kind === 'game') {
      // getWebSockets() still lists `ws` itself here, mid-close — exclude it by
      // identity so a displaced socket's close doesn't clobber the sink that just
      // replaced it (I4, ADR-050).
      if (otherHoldsSeat(this.ctx.getWebSockets(), att.seat, ws)) return;
      if (this.host) this.host.disconnect(att.seat);
      this.live = false;
      return;
    }
    if (!this.meta || this.meta.phase !== 'lobby') return;
    // Reconnect grace — F5 keeps the seat; closing the tab drops after LOBBY_GRACE_MS.
    // Same identity-exclusion as above: `ws` is still in getWebSockets() here.
    if (otherHoldsSeat(this.ctx.getWebSockets(), att.seat, ws, 'lobby')) return;
    const dropAt = Date.now() + LOBBY_GRACE_MS;
    this.meta.lobbyGrace = { ...(this.meta.lobbyGrace ?? {}), [String(att.seat)]: dropAt };
    this.meta.lastSeen = { ...this.meta.lastSeen, [String(att.seat)]: Date.now() };
    await this.ctx.storage.put('meta', this.meta);
    await this.scheduleNextAlarm();
    this.broadcastLobby();
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const att = readAttachment(ws);
    if (att?.kind === 'game' && this.host) {
      if (otherHoldsSeat(this.ctx.getWebSockets(), att.seat, ws)) return;
      this.host.disconnect(att.seat);
      this.live = false;
    }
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
  /** Feedback routing (ADR-044): GitHub is the record, Discord the notification. */
  GITHUB_TOKEN?: string;
  /** "owner/repo" */
  GITHUB_REPO?: string;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_GUILD_ID?: string;
  DISCORD_FORUM_CHANNEL_ID?: string;
  DISCORD_TAG_OPEN?: string;
  /** Release announcements (V1.6 fase 2, ADR-046). */
  DISCORD_NOVIDADES_CHANNEL_ID?: string;
  DISCORD_TAG_FIXED?: string;
  DISCORD_REPORTER_IDS?: string;
  /** V1.4 I1 (ADR-054): online decklist import resolves names against D1 — optional until `wrangler d1 create` + `pnpm cards:sync-d1` are run. */
  CARDS_DB?: D1Database;
}
