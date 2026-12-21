/**
 * One Durable Object = one online table (ADR-043). Hibernation WebSockets keep
 * clients connected while the isolate sleeps between EDH priority windows;
 * GameState is snapshotted to SQLite storage after every drive so eviction is safe.
 *
 * I2: create opens a waiting room (no Host yet). Humans claim a fixed seat and
 * keep a lobby WebSocket for presence + push; when every one of them said
 * "Pronto" the room fills the rest with LinearBots and then createGame.
 */
import { LinearBot } from '@mtg-runner/ai';
import { project, type GameConfig, type PlayerController, type PlayMode, type Seat, type StartingPlayerRule } from '@mtg-runner/engine';
import { WireDelta, Host, routeSeatMessage, type FromWorker, type HostRing, type HostSnapshot } from '@mtg-runner/host';
import { bundleCatalog, isBundleIndex, labelsFromPicks, roomConfig, seatArtPayload, seatDeckCounters, seatDeckEmblems, seatDeckTokens, visibleCardIds, type DeckBundle } from './bundles';
import { resolveDecklist } from './decklist';
import {
  autoClaim,
  backToLobby,
  dropSeat,
  everyoneReady,
  LOBBY_GRACE_MS,
  nextAlarmAt,
  occupancyOf,
  occupiedSeats,
  parseBotCount,
  parseRoomRules,
  planStart,
  roomEntropy,
  roomSeed,
  sanitizeNickname,
  seatsPastGrace,
  toGameSeats,
  type RoomPhase,
  type RoomRules,
} from './lobby';
import { edgeLog } from './log';
import { gameSocketsFor, otherHoldsSeat, readAttachment, type SeatAttachment } from './sockets';
import { lobbyEmptySince, lobbyReservations, roomDeadline } from './ttl';

export interface RoomMeta {
  tokens: Record<string, string>;
  botSeats: Seat[];
  seed: number;
  createdAt: number;
  lastActiveAt: number;
  /** Optional only for rooms stored before lifecycle deadlines were introduced. */
  lifetimeVersion?: 1;
  emptySince?: number | null;
  endedAt?: number | null;
  lobbyToken: string;
  phase: RoomPhase;
  lastSeen: Record<string, number>;
  /** lobby seat â†’ drop-at timestamp after lobby WS close (reconnect grace) */
  lobbyGrace?: Record<string, number>;
  /** lobby seat â†’ index into bundleCatalog() (lobby phase); remapped to game seats after start */
  deckPicks: Record<string, number>;
  /** lobby seat â†’ pasted decklist resolved against D1 (ADR-054); remapped to game seats after start; mutually exclusive with deckPicks for the same seat */
  customDecks: Record<string, DeckBundle>;
  /** lobby seat â†’ dense game seat, set at start */
  seatMap?: Record<string, number>;
  playerCount?: number;
  /** ADR-051: how the first player is decided; unset (old room, or client that never sent it) keeps seat 0 */
  firstPlayer?: StartingPlayerRule;
  /** how the table plays; set at create and changed by any seated claim, so everyone in the room sees it. Unset is the scripted game */
  play?: PlayMode;
  /** lobby seat â†’ nickname from the claim (polimento Â§4.2); remapped to game seats after start, where it is `players[].name` */
  names?: Record<string, string>;
  /** lobby seat â†’ said "Pronto"; the room starts when every occupied seat has. Cleared at start and by a rule change */
  ready?: Record<string, true>;
  /** how many empty seats become bots, the room's like `play`; unset fills every empty seat. Clamped to the empty seats at start */
  botCount?: number;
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

/** Compare only durable player decisions; presence/timing/ring bookkeeping is not activity. */
function hostActivity(host: Host) {
  const snap = host.snapshot();
  return {
    state: snap?.state,
    controls: JSON.stringify(snap && [snap.policies, snap.passTurnFromTurn, snap.defaultFullControl,
      snap.skipAheadSeen, snap.rewindRequest, snap.restartRequest]),
  };
}

export class Room implements DurableObject {
  private host: Host | null = null;
  private meta: RoomMeta | null = null;
  private live = false;
  /** Storage holds a room this code could not load; see load(). */
  private unavailable = false;
  private readonly departed = new WeakSet<WebSocket>();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {
    // Client heartbeat (I4, ADR-050): the platform answers 'ping' with 'pong'
    // without waking the isolate, so a half-open socket can be detected â€” and the
    // isolate re-evicted for cost â€” without ever leaving hibernation. Deliberately
    // doesn't touch lastActiveAt, so an idle-but-connected room still expires by TTL.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.ctx.blockConcurrencyWhile(() => this.load());
  }

  /**
   * The room as storage holds it. A room that cannot be read back (a snapshot
   * a migration cannot restore, a corrupt value) is kept as it is for a deploy
   * to fix and answers `room unavailable` meanwhile; nothing deletes it and no
   * alarm runs for it. Only this isolate remembers that: the next one tries
   * again, so a passing storage error heals itself.
   */
  private async load(): Promise<void> {
    this.host = null;
    this.meta = null;
    this.live = false;
    this.unavailable = false;
    try {
      this.meta = (await this.ctx.storage.get<RoomMeta>('meta')) ?? null;
      if (this.meta) {
        this.meta.phase = this.meta.phase ?? 'playing';
        this.meta.lobbyToken = this.meta.lobbyToken ?? '';
        this.meta.lastSeen = this.meta.lastSeen ?? {};
        this.meta.deckPicks = this.meta.deckPicks ?? {};
        this.meta.customDecks = this.meta.customDecks ?? {};
        this.meta.lobbyGrace = this.meta.lobbyGrace ?? {};
        this.meta.names = this.meta.names ?? {};
      }
      const stored = await this.ctx.storage.get<HostSnapshot | HostRing>(['host', 'ring']);
      const snap = stored.get('host') as HostSnapshot | undefined;
      if (this.meta?.phase === 'playing' && snap) {
        this.host = this.buildHost(this.meta.botSeats);
        this.host.restore(snap, stored.get('ring') as HostRing | undefined);
      }
      if (this.meta) {
        if (this.meta.lifetimeVersion !== 1) {
          const now = Date.now();
          this.meta.lifetimeVersion = 1;
          this.meta.emptySince = now;
          this.meta.endedAt = snap?.state.over ? (snap.timing?.endedAt ?? now) : null;
        }
        this.syncLifetime();
        await this.ctx.storage.put('meta', this.meta);
        await this.scheduleNextAlarm();
      }
    } catch (e) {
      edgeLog('room.load-failed', { roomId: roomIdOf(this.ctx), error: e instanceof Error ? e.message : 'erro' });
      this.host = null;
      this.meta = null;
      this.unavailable = true;
    }
  }

  /**
   * A write that failed leaves the table in memory ahead of storage, and the
   * next recycle of the isolate would quietly take it back. Take it back now
   * instead: every socket closes with 1011, the clients reconnect at once, and
   * they find the table as storage last saved it.
   */
  private async writeFailed(e: unknown): Promise<void> {
    edgeLog('room.persist-failed', { roomId: roomIdOf(this.ctx), error: e instanceof Error ? e.message : 'erro' });
    for (const ws of this.ctx.getWebSockets()) {
      this.departed.add(ws);
      try { ws.close(1011, 'save failed'); } catch { /* already closing */ }
    }
    await this.ctx.blockConcurrencyWhile(() => this.load());
  }

  private buildHost(botSeats: Seat[]): Host {
    const bots = new Map<Seat, PlayerController>(botSeats.map((seat) => [seat, new LinearBot(seat)]));
    return new Host({ bots, restartConfig: () => this.restartConfig() });
  }

  private restartConfig(): GameConfig | undefined {
    const meta = this.meta;
    if (!meta) return undefined;
    const n = meta.playerCount ?? 4;
    meta.seed = roomSeed();
    return { ...roomConfig(meta.seed, n, meta.botSeats, meta.deckPicks, meta.customDecks, meta.firstPlayer, meta.play, meta.names), entropy: roomEntropy() };
  }

  private liveLobbySeats(closing?: WebSocket): Set<Seat> {
    const seats = new Set<Seat>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === closing || this.departed.has(ws)) continue;
      const att = readAttachment(ws);
      if (att?.kind === 'lobby') seats.add(att.seat);
    }
    return seats;
  }

  /**
   * Seats nobody else may claim: an open lobby socket, or a disconnect grace
   * still running. The grace outlasts the occupancy window of `lastSeen`, and
   * a seat taken inside it would inherit the old token, deck and nickname.
   */
  private heldLobbySeats(now = Date.now()): Set<Seat> {
    const held = this.liveLobbySeats();
    for (const [seat, dropAt] of Object.entries(this.meta?.lobbyGrace ?? {})) {
      if (dropAt > now) held.add(Number(seat) as Seat);
    }
    return held;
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

  /**
   * Rebuild the Host's sinks from the sockets the platform kept (they outlive
   * the isolate through hibernation), then tell everyone who is away. Those
   * sockets already hold the board, so nothing is resent. `closing` is left
   * out: getWebSockets() still lists a socket in the middle of its own close.
   */
  private reattachSinks(closing?: WebSocket): void {
    if (!this.host || !this.meta) return;
    const n = this.meta.playerCount ?? 4;
    for (let seat = 0; seat < n; seat++) this.host.disconnect(seat as Seat, { silent: true });
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === closing || this.departed.has(ws)) continue;
      const att = readAttachment(ws);
      if (!att || att.kind !== 'game') continue;
      const seat = att.seat;
      // The socket outlived the isolate, and with it the board it shows: that board's definitions
      // are on the client already. Starting empty would resend them all after every hibernation.
      const state = this.host.getState();
      const wire = att.delta ? new WireDelta(state ? Object.keys(project(state, seat).defs) : []) : null;
      this.host.connect(
        seat,
        (message: FromWorker) => {
          try {
            ws.send(JSON.stringify(wire ? wire.encode(message) : message));
          } catch {
            /* socket already closing */
          }
        },
        { silent: true, rebind: true },
      );
    }
    this.live = true;
    this.host.broadcastPresence();
  }

  private ensureLive(): void {
    if (this.live || !this.host) return;
    this.reattachSinks();
  }

  /** Presence fan-out that works whether or not the isolate woke from hibernation. */
  private refreshPresence(): void {
    if (!this.host) return;
    if (this.live) this.host.broadcastPresence();
    else this.reattachSinks();
  }

  /**
   * The host snapshot alone â€” presence bookkeeping, without counting as table
   * activity. Nothing changed the table, so the stored ring still matches it.
   */
  private async persistHost(): Promise<void> {
    const snap = this.host?.snapshot();
    if (!snap) return;
    try {
      await this.ctx.storage.put('host', snap);
    } catch (e) {
      await this.writeFailed(e);
      throw e;
    }
  }

  /**
   * Snapshot and rewind ring in one atomic write, under separate keys: each
   * key has its own 2 MiB, and the state alone is already a good part of one.
   */
  private async persistGame(host: Host): Promise<void> {
    const snap = host.snapshot();
    if (!snap) return;
    const ring = host.ringSnapshot();
    await this.ctx.storage.put(ring ? { host: snap, ring } : { host: snap });
  }

  private async scheduleNextAlarm(closing?: WebSocket): Promise<void> {
    if (!this.meta) return;
    const now = Date.now();
    const live = this.liveLobbySeats(closing);
    const reservations = this.meta.phase === 'lobby'
      ? Object.fromEntries(Object.entries(lobbyReservations(this.meta.lastSeen, this.meta.lobbyGrace))
        .filter(([seat, at]) => !live.has(Number(seat) as Seat) && at > now))
      : {};
    await this.ctx.storage.setAlarm(
      nextAlarmAt(roomDeadline(this.lifetime()).at, reservations, now, this.host?.presenceDueAt() ?? null),
    );
  }

  private lifetime() {
    return { ...this.meta!, emptySince: this.meta!.emptySince ?? null, endedAt: this.meta!.endedAt ?? null };
  }

  private syncLifetime(now = Date.now(), closing?: WebSocket): void {
    const meta = this.meta;
    if (!meta) return;
    if (meta.phase === 'lobby') {
      meta.emptySince = lobbyEmptySince(meta.lastSeen, meta.lobbyGrace, this.liveLobbySeats(closing), meta.emptySince ?? null, now);
      meta.endedAt = null;
    } else {
      const present = this.ctx.getWebSockets().some((ws) => {
        if (ws === closing || this.departed.has(ws)) return false;
        const att = readAttachment(ws);
        return att?.kind === 'game' && !!meta.tokens[String(att.seat)] && !meta.botSeats.includes(att.seat);
      });
      meta.emptySince = present ? null : (meta.emptySince ?? now);
      if (this.host?.getState()?.over) meta.endedAt ??= this.host.snapshot()?.timing?.endedAt ?? now;
      else meta.endedAt = null;
    }
  }

  /** Also run at ingress: a delayed alarm must never allow an expired room to revive. */
  private async expireIfDue(now = Date.now(), updatePresence = true): Promise<boolean> {
    if (!this.meta) return false;
    const before = [this.meta.emptySince, this.meta.endedAt];
    if (updatePresence) this.syncLifetime(now);
    const deadline = roomDeadline(this.lifetime());
    if (now < deadline.at) {
      if (before[0] !== this.meta.emptySince || before[1] !== this.meta.endedAt) {
        await this.ctx.storage.put('meta', this.meta);
        await this.scheduleNextAlarm();
      }
      return false;
    }
    edgeLog('room.expired', { roomId: roomIdOf(this.ctx), phase: this.meta.phase, reason: deadline.reason });
    this.meta = null;
    this.host = null;
    this.live = false;
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.close(1001, 'room expired'); } catch { /* already closing */ }
    }
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
    return true;
  }

  private claimedPayload(seat: number) {
    const key = String(seat);
    const custom = this.meta!.customDecks[key];
    return {
      seat,
      token: this.meta!.tokens[key],
      phase: this.meta!.phase,
      deckIndex: this.meta!.deckPicks[key] ?? null,
      customDeck: custom ? { name: custom.name, stats: custom.stats } : null,
    };
  }

  /**
   * Claim once the game is on. A token this browser saved still names its seat
   * â†’ straight back to it, nothing changes. Otherwise `takeover` sits on a
   * human seat from another device: the seat's token rotates, its old socket
   * closes with 4409 and the rest of the table hears `seatReclaimed`. Any human
   * seat can be taken, away or not â€” among friends a half-open socket that the
   * room still thinks is live must not lock its owner out; the old device and
   * everyone else are told.
   */
  private async claimInGame(body: { token?: string; seat?: number; takeover?: boolean }): Promise<Response> {
    const meta = this.meta!;
    const n = meta.playerCount ?? 4;
    const human = (s: number) => Number.isInteger(s) && s >= 0 && s < n && !meta.botSeats.includes(s as Seat);
    if (body.token) {
      for (const [s, tok] of Object.entries(meta.tokens)) {
        if (human(Number(s)) && timingSafeEqual(body.token, tok)) return Response.json(this.claimedPayload(Number(s)));
      }
    }
    if (body.takeover !== true || body.seat === undefined) return Response.json({ error: 'started' }, { status: 409 });
    const seat = body.seat;
    if (!human(seat)) return Response.json({ error: 'invalid-seat' }, { status: 400 });
    meta.tokens[String(seat)] = randomToken();
    await this.persist();
    const notice = JSON.stringify({ type: 'seatReclaimed', seat } satisfies FromWorker);
    for (const ws of this.ctx.getWebSockets()) {
      const att = readAttachment(ws);
      if (att?.kind !== 'game') continue;
      try {
        if (att.seat === seat) ws.close(4409, 'replaced');
        else ws.send(notice);
      } catch {
        /* closing */
      }
    }
    edgeLog('room.takeover', { roomId: roomIdOf(this.ctx), seat });
    return Response.json(this.claimedPayload(seat));
  }

  /**
   * "PrÃ³xima partida" (polimento 1.10): a person at a finished game takes the
   * room back to the waiting room. Whoever has a game socket now keeps its
   * lobby seat, deck and nickname; a seat away is left free. The rules stay
   * the room's. Every game socket hears `nextGame` (with what it needs to find
   * the waiting room) and closes with 4410; the next start is a new game.
   */
  private async nextGame(body: { seat?: number; token?: string }): Promise<Response> {
    const meta = this.meta!;
    // a second click lands after the first already took the room back: nothing to do
    if (meta.phase !== 'playing' || !this.host) return Response.json({ error: 'not-playing' }, { status: 409 });
    const seat = body.seat;
    const n = meta.playerCount ?? 4;
    const expected = seat === undefined ? undefined : meta.tokens[String(seat)];
    if (
      seat === undefined ||
      !Number.isInteger(seat) ||
      seat < 0 ||
      seat >= n ||
      meta.botSeats.includes(seat as Seat) ||
      !body.token ||
      !expected ||
      !timingSafeEqual(body.token, expected)
    ) {
      return Response.json({ error: 'invalid token' }, { status: 403 });
    }
    if (!this.host.getState()?.over) return Response.json({ error: 'not-over' }, { status: 409 });

    const sockets = this.ctx.getWebSockets();
    const present = new Set<number>([seat]);
    for (let s = 0; s < n; s++) {
      if (!meta.botSeats.includes(s as Seat) && gameSocketsFor(sockets, s as Seat).length > 0) present.add(s);
    }
    const now = Date.now();
    const back = backToLobby(
      { tokens: meta.tokens, deckPicks: meta.deckPicks, customDecks: meta.customDecks, names: meta.names ?? {} },
      meta.seatMap ?? {},
      present,
      now,
      randomToken,
    );
    Object.assign(meta, back);
    meta.phase = 'lobby';
    meta.ready = {};
    meta.emptySince = null;
    meta.endedAt = null;
    meta.botSeats = [];
    meta.seed = roomSeed();
    delete meta.seatMap;
    delete meta.playerCount;
    this.host = null;
    this.live = false;
    await this.ctx.storage.delete(['host', 'ring']);
    await this.persist(true);

    const notice = JSON.stringify({ type: 'nextGame', by: seat as Seat, roomId: roomIdOf(this.ctx), lobbyToken: meta.lobbyToken } satisfies FromWorker);
    for (const ws of sockets) {
      if (readAttachment(ws)?.kind !== 'game') continue;
      try {
        ws.send(notice);
        ws.close(4410, 'next game');
      } catch {
        /* closing */
      }
    }
    edgeLog('room.next', { roomId: roomIdOf(this.ctx), seat, playerCount: present.size });
    return Response.json(this.lobbyPayload(now));
  }

  /**
   * The waiting room becomes the game: people pack into dense game seats, the
   * room's bot count fills empty ones, and lobby sockets close so clients open
   * game sockets. `opts` is what an older client's `/start` body still names.
   */
  private async startGame(opts: { rules?: RoomRules; botCount?: number }): Promise<{ ok: true } | { ok: false; error: string }> {
    const now = Date.now();
    const meta = this.meta!;
    const firstPlayer: StartingPlayerRule | undefined = opts.rules?.firstPlayer ?? meta.firstPlayer;
    const play = (opts.rules?.play ?? meta.play) === 'table' ? ('table' as const) : undefined;
    const occupied = occupiedSeats(meta.lastSeen, now, this.heldLobbySeats(now));
    const missingDecks = occupied.filter(
      (s) => !isBundleIndex(meta.deckPicks[String(s)]) && !meta.customDecks[String(s)],
    );
    if (missingDecks.length > 0) {
      return { ok: false, error: 'need-decks' };
    }
    const empty = 4 - occupied.length;
    // table mode is humans only: no bot fills an empty seat, and two people are the minimum
    if (play === 'table' && opts.botCount !== undefined && Number(opts.botCount) !== 0) {
      return { ok: false, error: 'table mode has no bots' };
    }
    if (play === 'table' && occupied.length < 2) {
      return { ok: false, error: 'need at least two players (table mode has no bots)' };
    }
    // a count in the body (older client) is taken as sent; the room's own is clamped to the seats still empty
    const botCount =
      play === 'table' ? 0 : opts.botCount !== undefined ? Number(opts.botCount) : Math.min(meta.botCount ?? empty, empty);
    const plan = planStart(occupied, botCount);
    if (!plan.ok) {
      const message =
        plan.error === 'need-two'
          ? 'need at least two players (humans + bots)'
          : plan.error === 'need-human'
            ? 'need at least one occupied seat'
            : 'invalid botCount';
      return { ok: false, error: message };
    }

    const tokens: Record<string, string> = {};
    const deckByGame: Record<string, number> = {};
    const customByGame: Record<string, DeckBundle> = {};
    for (const lobbySeat of occupied) {
      const gameSeat = plan.seatMap[String(lobbySeat)]!;
      const tok = meta.tokens[String(lobbySeat)];
      if (tok) tokens[String(gameSeat)] = tok;
      const custom = meta.customDecks[String(lobbySeat)];
      if (custom) {
        customByGame[String(gameSeat)] = custom;
      } else {
        const pick = meta.deckPicks[String(lobbySeat)];
        if (isBundleIndex(pick)) deckByGame[String(gameSeat)] = pick;
      }
    }

    meta.botSeats = plan.botGameSeats;
    meta.tokens = tokens;
    meta.seatMap = plan.seatMap;
    meta.playerCount = plan.playerCount;
    meta.deckPicks = deckByGame;
    meta.customDecks = customByGame;
    meta.names = toGameSeats(meta.names ?? {}, plan.seatMap);
    meta.lobbyGrace = {};
    meta.ready = {};
    meta.phase = 'playing';
    meta.emptySince = now;
    meta.endedAt = null;
    meta.firstPlayer = firstPlayer;
    meta.play = play;
    this.host = this.buildHost(plan.botGameSeats);
    await this.host.create({
      ...roomConfig(meta.seed, plan.playerCount, plan.botGameSeats, deckByGame, customByGame, firstPlayer, play, meta.names),
      entropy: roomEntropy(),
    });
    await this.persist(true);
    this.broadcastLobby();
    // Lobby sockets are done â€” clients close and open game WS.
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
      phase: meta.phase,
      playerCount: plan.playerCount,
      botCount: plan.botGameSeats.length,
    });
    return { ok: true };
  }

  /** Who sits where in a running game, for the invite's "Voltar ao assento" â€” names and presence are public. */
  private gameSeats(now: number) {
    if (!this.host || !this.meta) return null;
    const state = this.host.getState();
    if (!state) return null;
    this.ensureLive();
    const away = new Map(this.host.presence(now).map((a) => [a.seat, a.since]));
    const sockets = this.ctx.getWebSockets();
    return state.players.map((p, seat) => ({
      seat,
      name: p.name,
      bot: this.meta!.botSeats.includes(seat as Seat),
      lost: !!p.lost,
      connected: gameSocketsFor(sockets, seat as Seat).length > 0,
      awaySince: away.get(seat as Seat) ?? null,
    }));
  }

  /** Throws after writeFailed() when storage refuses, so the caller stops before answering. */
  private async persist(activity = false, closing?: WebSocket): Promise<void> {
    if (!this.meta) return;
    try {
      if (this.host) await this.persistGame(this.host);
      if (activity) this.meta.lastActiveAt = Date.now();
      this.syncLifetime(Date.now(), closing);
      await this.ctx.storage.put('meta', this.meta);
      await this.scheduleNextAlarm(closing);
    } catch (e) {
      await this.writeFailed(e);
      throw e;
    }
  }

  private lobbyPayload(now = Date.now()) {
    if (!this.meta) return null;
    return {
      phase: this.meta.phase,
      labels: labelsFromPicks(this.meta.deckPicks, this.meta.customDecks),
      botSeats: this.meta.botSeats,
      occupancy: occupancyOf(this.meta.lastSeen, now, this.heldLobbySeats(now)),
      catalog: bundleCatalog(),
      deckPicks: this.meta.deckPicks,
      // Name/stats only â€” the client doesn't need the full CardDefinition[]/art
      // just to show what a seat resolved, and def art art/scripts can be large.
      // The commander count lets the lobby warn about a list read without one.
      // The first commander's art dresses the seat, as a catalog pick's does.
      customDecks: Object.fromEntries(
        Object.entries(this.meta.customDecks).map(([seat, d]) => {
          const first = d.list.commanders?.[0];
          const art = first ? d.art[first] : undefined;
          return [seat, { name: d.name, stats: d.stats, commanders: d.list.commanders?.length ?? 0, ...(art ? { art } : {}) }];
        }),
      ),
      seatMap: this.meta.seatMap ?? null,
      playerCount: this.meta.playerCount ?? null,
      // lobby seat â†’ nickname; after start, keyed by game seat
      names: this.meta.names ?? {},
      // the room's rules, the same for everyone in it; `firstPlayer` null is a room from before they were shared (seat 0 starts)
      play: this.meta.play ?? 'scripted',
      firstPlayer: this.meta.firstPlayer ?? null,
      // lobby seat â†’ said "Pronto"; null bot count fills every empty seat
      ready: this.meta.ready ?? {},
      botCount: this.meta.botCount ?? null,
      game: this.meta.phase === 'playing' ? this.gameSeats(now) : null,
    };
  }

  private async applyExpiredGraces(now = Date.now()): Promise<boolean> {
    if (!this.meta || this.meta.phase !== 'lobby') return false;
    const grace = this.meta.lobbyGrace ?? {};
    // Claims that never opened a socket must release their tokens/decks too.
    const expired = seatsPastGrace(lobbyReservations(this.meta.lastSeen, grace), now, this.liveLobbySeats());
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
      delete this.meta.names?.[String(seat)];
      delete this.meta.ready?.[String(seat)];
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
    if (this.unavailable) return;
    if (!this.meta) {
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if (await this.expireIfDue()) return;
    await this.applyExpiredGraces();

    if (!this.meta) return;
    // a seat that never connected may have just turned away (Host.presenceDueAt)
    if (this.host && this.meta.phase === 'playing') {
      this.refreshPresence();
      await this.persistHost();
    }
    await this.ctx.storage.put('meta', this.meta);
    await this.scheduleNextAlarm();
  }

  /**
   * A socket that reaches a room already gone. A browser never sees the HTTP
   * status of a refused upgrade, so a 404 reads as a dropped connection and
   * the table keeps retrying; the close an expiry sends tells it to stop.
   */
  private expiredSocket(): Response {
    return this.closedSocket(1001, 'room expired');
  }

  private closedSocket(code: number, reason: string): Response {
    const pair = new WebSocketPair();
    pair[1].accept();
    pair[1].close(code, reason);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const upgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
    if (this.unavailable) {
      return upgrade ? this.closedSocket(1011, 'room unavailable') : Response.json({ error: 'room unavailable' }, { status: 503 });
    }
    if (await this.expireIfDue()) return upgrade ? this.expiredSocket() : Response.json({ error: 'no room' }, { status: 404 });
    await this.applyExpiredGraces();

    if (request.method === 'POST' && url.pathname === '/init') {
      if (this.meta) return Response.json({ error: 'room already exists' }, { status: 409 });
      // the creator's rules open the room; a rule it does not know is left out, not refused
      let initBody: { play?: unknown; firstPlayer?: unknown } = {};
      try {
        initBody = (await request.json()) as typeof initBody;
      } catch {
        /* empty body: the scripted game, seat 0 starts */
      }
      const playRule = parseRoomRules({ play: initBody?.play });
      const firstRule = parseRoomRules({ firstPlayer: initBody?.firstPlayer });
      const seed = roomSeed();
      const tokens: Record<string, string> = {};
      for (let seat = 0; seat < 4; seat++) tokens[String(seat)] = randomToken();
      const now = Date.now();
      this.meta = {
        tokens,
        botSeats: [],
        seed,
        createdAt: now,
        lastActiveAt: now,
        lifetimeVersion: 1,
        emptySince: now,
        endedAt: null,
        lobbyToken: randomToken(),
        phase: 'lobby',
        lastSeen: {},
        lobbyGrace: {},
        deckPicks: {},
        customDecks: {},
        names: {},
        ...(playRule.ok ? playRule.rules : {}),
        ...(firstRule.ok ? firstRule.rules : {}),
      };
      await this.persist();
      edgeLog('room.init', { roomId: roomIdOf(this.ctx), phase: this.meta.phase });
      return Response.json({
        lobbyToken: this.meta.lobbyToken,
        phase: this.meta.phase,
        labels: labelsFromPicks({}),
        botSeats: [],
        catalog: bundleCatalog(),
      });
    }

    if (request.method === 'GET' && (url.pathname === '/lobby' || url.pathname === '/meta')) {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      const lobby = url.searchParams.get('lobby') ?? '';
      if (!timingSafeEqual(lobby, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      // Read-only â€” presence is lobby WebSocket, not GET heartbeat.
      return Response.json(this.lobbyPayload());
    }

    /**
     * Art for the pasted decks at this table (ADR-055). The client ships the
     * catalog bundles itself, so only a pasted list has art it cannot know â€”
     * without this a pasted deck plays as blank cards. Read-only, behind the
     * seat token: a seat gets its own deck's art and, of the others, only the
     * cards it already sees â€” the client asks again as more cards come into
     * view. The lobby token is shared by everyone at the table, so it opens
     * nothing here. `tokens` rides along: the tokens the seat's own deck makes,
     * for the token window (polimento 1.4b).
     */
    if (request.method === 'GET' && url.pathname === '/art') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      const seat = Number(url.searchParams.get('seat'));
      const token = url.searchParams.get('token') ?? '';
      const seatToken = this.meta.tokens[String(seat)];
      if (!token || !seatToken || !timingSafeEqual(token, seatToken)) return Response.json({ error: 'invalid token' }, { status: 403 });
      const visible = this.meta.phase === 'playing' ? visibleCardIds(this.host?.getState() ?? null, seat) : new Set<string>();
      const tokens = seatDeckTokens(this.meta.deckPicks, this.meta.customDecks, seat);
      const emblems = seatDeckEmblems(this.meta.deckPicks, this.meta.customDecks, seat);
      const counters = seatDeckCounters(this.meta.deckPicks, this.meta.customDecks, seat);
      return Response.json({ ...seatArtPayload(this.meta.customDecks, seat, visible), tokens, emblems, counters });
    }

    if (request.method === 'POST' && url.pathname === '/claim') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: {
        lobbyToken?: string;
        seat?: number;
        prefer?: number;
        token?: string;
        deckIndex?: number;
        /** ADR-054: pasted decklist text, resolved against D1 â€” mutually exclusive with deckIndex */
        decklistText?: string;
        /** after start: sit on `seat` from another device (claimInGame) */
        takeover?: boolean;
        /** how this seat shows at the table; empty clears it back to the deck's name. Lobby only */
        nickname?: string;
        /** the room's rules, for everyone; any seated claim may change them. Lobby only */
        play?: string;
        firstPlayer?: string;
        /** how many empty seats become bots; null fills them all. The room's, like `play`. Lobby only */
        botCount?: number | null;
        /** "Pronto": the room starts once every seat in it said so. Needs a deck. Lobby only */
        ready?: boolean;
      } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 });
      }
      if (!body.lobbyToken || !timingSafeEqual(body.lobbyToken, this.meta.lobbyToken)) {
        return Response.json({ error: 'invalid lobby token' }, { status: 403 });
      }
      if (this.meta.phase === 'playing') return this.claimInGame(body);
      const rules = parseRoomRules(body);
      if (!rules.ok) return Response.json({ error: rules.error }, { status: 400 });
      const bots = parseBotCount(body.botCount);
      if (!bots.ok) return Response.json({ error: 'invalid botCount' }, { status: 400 });
      const now = Date.now();
      const live = this.heldLobbySeats(now);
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
      let newlyOccupied = !occupiedSeats(this.meta.lastSeen, now, live).includes(result.seat);
      const previousConfig = JSON.stringify([this.meta.deckPicks, this.meta.customDecks, this.meta.names, this.meta.play, this.meta.firstPlayer, this.meta.botCount, this.meta.ready]);
      const previousRules = JSON.stringify([this.meta.play ?? 'scripted', this.meta.firstPlayer, this.meta.botCount]);
      // Refreshing a saved token is not a new reservation. Only opening its socket
      // cancels the old disconnect grace, so repeated HTTP cannot keep it occupied.
      if (newlyOccupied) {
        this.meta.lastSeen = result.lastSeen;
        if (this.meta.lobbyGrace) delete this.meta.lobbyGrace[String(result.seat)];
      }

      // ADR-054: a pasted decklist wins over a bundle index for the same call
      // (the UI only ever sends one or the other). Resolution failure leaves
      // the seat claim intact â€” "a pessoa continua sentada, sÃ³ nÃ£o tem deck
      // ainda" â€” same as any other invalid action not touching prior state.
      let deckError: { error: string; missing?: string[] } | null = null;
      const seatKey = String(result.seat);
      const previousDeck = JSON.stringify([this.meta.deckPicks[seatKey], this.meta.customDecks[seatKey]]);
      if (typeof body.decklistText === 'string' && body.decklistText.trim()) {
        const seatToken = this.meta.tokens[seatKey];
        const resolved = await resolveDecklist(this.env.CARDS_DB, body.decklistText);
        // Other requests run during that wait. A start re-keys tokens, decks and
        // names to game seats, where this lobby seat's number may be someone
        // else's; a lapsed reservation rotates the seat's token and may hand the
        // seat on. Re-check before writing anything under `seatKey`.
        if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
        if (this.meta.phase !== 'lobby') return this.claimInGame({ token: seatToken });
        if (this.meta.tokens[seatKey] !== seatToken) {
          // Dropped meanwhile. Nobody was given the new token unless the seat has
          // a reservation or a socket again; if not, sit this claimant back down.
          if (this.meta.lastSeen[seatKey] !== undefined || this.heldLobbySeats().has(result.seat)) {
            return Response.json({ error: 'taken' }, { status: 409 });
          }
          this.meta.lastSeen = { ...this.meta.lastSeen, [seatKey]: Date.now() };
          newlyOccupied = true;
        }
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
      if (body.nickname !== undefined) {
        const nickname = sanitizeNickname(body.nickname);
        const names = { ...(this.meta.names ?? {}) };
        if (nickname) names[seatKey] = nickname;
        else delete names[seatKey];
        this.meta.names = names;
      }
      Object.assign(this.meta, rules.rules);
      if (bots.value === null) delete this.meta.botCount;
      else if (bots.value !== undefined) this.meta.botCount = bots.value;
      // "Pronto" was said to a table as it stood: new rules ask everyone again,
      // and a seat that changes its own deck asks itself again
      const ready = { ...(this.meta.ready ?? {}) };
      if (previousRules !== JSON.stringify([this.meta.play ?? 'scripted', this.meta.firstPlayer, this.meta.botCount])) {
        for (const key of Object.keys(ready)) delete ready[key];
      }
      if (previousDeck !== JSON.stringify([this.meta.deckPicks[seatKey], this.meta.customDecks[seatKey]])) delete ready[seatKey];
      const seatHasDeck = isBundleIndex(this.meta.deckPicks[seatKey]) || !!this.meta.customDecks[seatKey];
      if (body.ready === true && seatHasDeck) ready[seatKey] = true;
      else if (body.ready === false) delete ready[seatKey];
      this.meta.ready = ready;
      const changed = previousConfig !== JSON.stringify([this.meta.deckPicks, this.meta.customDecks, this.meta.names, this.meta.play, this.meta.firstPlayer, this.meta.botCount, this.meta.ready]);
      await this.persist(newlyOccupied || changed);
      edgeLog('room.claim', { roomId: roomIdOf(this.ctx), seat: result.seat, phase: this.meta.phase });
      // the last "Pronto" starts the room; a table that cannot start yet (one person at a hand-played table) just waits
      const nowAll = Date.now();
      if (body.ready === true && everyoneReady(occupiedSeats(this.meta.lastSeen, nowAll, this.heldLobbySeats(nowAll)), this.meta.ready)) {
        const started = await this.startGame({});
        if (started.ok) {
          const gameSeat = this.meta.seatMap?.[seatKey];
          if (gameSeat !== undefined) return Response.json(this.claimedPayload(gameSeat));
        }
      }
      this.broadcastLobby();
      const claimed = this.claimedPayload(result.seat);
      if (deckError) return Response.json({ ...claimed, deckError }, { status: 422 });
      return Response.json(claimed);
    }

    if (request.method === 'POST' && url.pathname === '/start') {
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: { lobbyToken?: string; botCount?: number; firstPlayer?: string; play?: string } = {};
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
      // The rules are the room's (set at create, changed by claims, seen by all).
      // A body that still names them (a client from before they were shared) wins, as it did.
      const rules = parseRoomRules(body);
      if (!rules.ok) return Response.json({ error: rules.error }, { status: 400 });
      // the room starts only when everyone in it said "Pronto" (an older client still sends /start)
      const now = Date.now();
      if (!everyoneReady(occupiedSeats(this.meta.lastSeen, now, this.heldLobbySeats(now)), this.meta.ready)) {
        return Response.json({ error: 'need-ready' }, { status: 409 });
      }
      const started = await this.startGame({ rules: rules.rules, botCount: body.botCount });
      if (!started.ok) return Response.json({ error: started.error }, { status: 400 });
      return Response.json(this.lobbyPayload(now));
    }

    if (request.method === 'POST' && url.pathname === '/next') {
      if (!this.meta) return Response.json({ error:ßÍt¶‰ËkºwµçbFW6W&–Æ—¦TGF6†ÖVçB‚’°¢&WGW&âF†—2æGC°¢Ğ¢6VæB†Ó¢7G&–ær’°¢F†—2ç6VçBçW6‚†ÒÓÓÒwöærròÒ¢¥4ôâç'6R†Ò’“°¢Ğ¢6Æ÷6R†6öFS¢çVÖ&W"Â&V6öã¢7G&–ær’°¢F†—2æ6Æ÷6VBÒ²6öFRÂ&V6öâÓ°¢Ğ§Ğ ¢ò¢¢7F÷&vRæB6ö6¶WG2÷WFÆ—fRF†Rö&¦V7BÂ2F†W’FòF‡&÷Vv‚†–&W&æF–öã¢6V6öæB&ööÒ÷fW"F†R6ÖR—"—2v¶R×Wâ¢ğ¦gVæ7F–öâÖVÖ÷'•7FFR†æÖS¢7G&–ærÂFFÒæWrÖÇ7G&–ærÂVæ¶æ÷vãâ‚’Â6ö6¶WG3¢f¶U6ö6¶WEµÒÒµÒ’°¢ÆWB&VG“¢&öÖ—6SÇVæ¶æ÷vãâÒ&öÖ—6Rç&W6öÇfR‚“°¢ÆWBÆ&ÔC¢çVÖ&W"ÂçVÆÂÒçVÆÃ°¢6öç7B7FFRÒ°¢–C¢ö&¦V7D–B†æÖR’À¢FFÀ¢6ö6¶WG2À¢7F÷&vS¢°¢òòöæR¶W’v—fW2F†RfÇVS²Æ—7Böb¶W—2v—fW2ÖöbF†÷6R&W6Vç@¢vWC¢7–æ2†¶W“¢7G&–ærÂ7G&–æuµÒ’Óà¢'&’æ—4'&’†¶W’¢òæWrÖ†¶W’æf–ÇFW"‚†²’ÓâFFæ†2†²’’æÖ‚†²’Óâ¶²Â7G'V7GW&VD6ÆöæR†FFævWB†²’•Ò’¢¢7G'V7GW&VD6ÆöæR†FFævWB†¶W’’’À¢WC¢7–æ2†¶W“¢7G&–ærÂ&V6÷&CÇ7G&–ærÂVæ¶æ÷vãâÂfÇVSó¢Væ¶æ÷vâ’Óâ°¢6öç7BVçG&–W2ÒG—Vöb¶W’ÓÓÒw7G&–ærrò²¶¶W•Ó¢fÇVRÒ¢¶W“°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2†VçG&–W2’’FFç6WB†²Â7G'V7GW&VD6ÆöæR‡b’“°¢ÒÀ¢FVÆWFS¢7–æ2†¶W“¢7G&–ærÂ7G&–æuµÒ’Óâ°¢f÷"†6öç7B²öb'&’æ—4'&’†¶W’’ò¶W’¢¶¶W•Ò’FFæFVÆWFR†²“°¢ÒÀ¢FVÆWFTÆÃ¢7–æ2‚’ÓâFFæ6ÆV"‚’À¢6WDÆ&Ó¢7–æ2†C¢çVÖ&W"’Óâ²Æ&ÔBÒC²ÒÀ¢vWDÆ&Ó¢7–æ2‚’ÓâÆ&ÔBÀ¢FVÆWFTÆ&Ó¢7–æ2‚’Óâ²Æ&ÔBÒçVÆÃ²ÒÀ¢ÒÀ¢vWEvV%6ö6¶WG3¢‚’Óâ6ö6¶WG2À¢66WEvV%6ö6¶WC¢‡w3¢f¶U6ö6¶WB’Óâ²6ö6¶WG2çW6‚‡w2“²ÒÀ¢6WEvV%6ö6¶WDWFõ&W7öç6S¢‚’Óâ·ÒÀ¢&Æö6´6öæ7W'&Væ7•v†–ÆS¢†fã¢‚’Óâ&öÖ—6SÇVæ¶æ÷vãâ’Óâ‡&VG’Òfâ‚’’À¢&VG“¢‚’Óâ&VG’À¢Ó°¢&WGW&â7FFS°§Ğ §G—RÖVÖ÷'•&ööÒÒ²&ööÓ¢&ööÓ²&VG“¢‚’Óâ&öÖ—6SÇVæ¶æ÷vãã²7FFS¢&WGW&åG—SÇG—VöbÖVÖ÷'•7FFSâÓ°¦6öç7B&öö×4öbÒæWrvV´ÖÄVçbÂÖÇ7G&–ærÂÖVÖ÷'•&ööÓãâ‚“° ¦gVæ7F–öâÖVÖ÷'”Vçb‚“¢Vçb°¢6öç7B&öö×2ÒæWrÖÇ7G&–ærÂÖVÖ÷'•&ööÓâ‚“°¢ÆWBæW‡BÒ°¢6öç7BVçbÒ·Ò2Vçc°¢ö&¦V7Bæ76–vâ†VçbÂ°¢$ôôÕ3¢°¢æWuVæ—VT–C¢‚’Óâö&¦V7D–B†&ööÒG¶æW‡B²·Ö’À¢–Dg&öÕ7G&–æs¢‡3¢7G&–ær’Óâ°¢–b‚õç&ööÕÆB²BòçFW7B‡2’’F‡&÷ræWrW'&÷"‚v–çfÆ–B–Br“°¢&WGW&âö&¦V7D–B‡2“°¢ÒÀ¢vWC¢†–C¢²Fõ7G&–ær‚“¢7G&–ærÒ’Óâ°¢6öç7BæÖRÒ–BçFõ7G&–ær‚“°¢–b‚&öö×2æ†2†æÖR’’°¢6öç7B7FFRÒÖVÖ÷'•7FFR†æÖR“°¢&öö×2ç6WB†æÖRÂ²&ööÓ¢æWr&ööÒ‡7FFR2æWfW"ÂVçb’Â&VG“¢7FFRç&VG’Â7FFRÒ“°¢Ğ¢6öç7B²&ööÒÂ&VG’ÒÒ&öö×2ævWB†æÖR’°¢òòv÷&¶W&B†öÆG2WfW'’&WVW7BVçF–ÂF†R6öç7G'V7F÷"w2ÆöB6WGFÆW0¢&WGW&â²fWF6ƒ¢7–æ2‡&W¢&WVW7B’Óâ†v—B&VG’‚’Â&ööÒæfWF6‚‡&W’’Ó°¢ÒÀ¢ÒÀ¢Ä”Ô•DU#¢°¢–Dg&öÔæÖS¢†æÖS¢7G&–ær’Óâö&¦V7D–B†æÖR’À¢vWC¢‚’Óâ‡²fWF6ƒ¢7–æ2‚’Óâ&W7öç6Ræ§6öâ‡²ö³¢G'VRÒ’Ò’À¢ÒÀ¢Ò“°¢&öö×4öbç6WB†VçbÂ&öö×2“°¢&WGW&âVçc°§Ğ ¢ò¢¢v¶RF†R&ööÒw2ö&¦V7Bv–â÷fW"F†R7F÷&vRæB6ö6¶WG2—BÆVgB&V†–æBâ¢ğ¦7–æ2gVæ7F–öâv¶R†Vçc¢VçbÂ&ööÔ–C¢7G&–ær“¢&öÖ—6SÄÖVÖ÷'•&ööÓâ°¢6öç7BöÆBÒ&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’°¢6öç7B7FFRÒÖVÖ÷'•7FFR‡&ööÔ–BÂöÆBç7FFRæFFÂöÆBç7FFRç6ö6¶WG2“°¢6öç7Bvö¶VâÒ²&ööÓ¢æWr&ööÒ‡7FFR2æWfW"ÂVçb’Â&VG“¢7FFRç&VG’Â7FFRÓ°¢v—Bvö¶Vâç&VG’‚“°¢&öö×4öbævWB†Vçb’ç6WB‡&ööÔ–BÂvö¶Vâ“°¢&WGW&âvö¶Vã°§Ğ ¦6öç7B6ÆÂÒ†Vçc¢VçbÂFƒ¢7G&–ærÂ–æ—Có¢&WVW7D–æ—B’Óâv÷&¶W"æfWF6‚†æWr&WVW7B†‡GG3¢òöVFvRæW†×ÆRG·F‡ÖÂ–æ—B’ÂVçb“°¦6öç7B&u÷7BÒ†Vçc¢VçbÂFƒ¢7G&–ærÂ&öG“¢Væ¶æ÷vâ’Óà¢6ÆÂ†VçbÂF‚Â²ÖWF†öC¢uõ5BrÂ†VFW'3¢²t6öçFVçBÕG—Rs¢vÆ–6F–öâö§6öârÒÂ&öG“¢¥4ôâç7G&–æv–g’†&öG’’Ò“° ¢ò¢ ¢¢WfW'’6VB6–B%&öçFò"Âv—F†÷WBF†R6Æ–ÒF†Bv÷VÆB7F'BF†R&ööÒöà¢¢F†RÆ7BöæS¢F†RFW7G2F†BG&—fR÷7F'F&R&÷WBv†B6öÖW2gFW"—Bà¢¢F†R%&öçFò"FW7G2&VÆ÷rW6R&u÷7FæB&VÂ6Æ–×2à¢¢ğ¦gVæ7F–öâWfW'–öæU6–E&VG’†Vçc¢VçbÂFƒ¢7G&–ær’°¢6öç7B–BÒF‚æÖF6‚‚õåÂ÷&öö×5Âò…µâõÒ²•Â÷7F'BBò“òå³Ó°¢6öç7BÒÒ–Bò&öö×4öbævWB†Vçb“òævWB†–B’¢VæFVf–æVC°¢6öç7BÖWFÒÒbb†Òç&ööÒ2Væ¶æ÷vâ2²ÖWF¢&ööÔÖWFÂçVÆÂÒ’æÖWF°¢–b†ÖWF’ÖWFç&VG’Òö&¦V7Bæg&öÔVçG&–W2…³ÂÂ"Â5ÒæÖ‚‡2’Óâµ7G&–ær‡2’ÂG'VR26öç7EÒ’“°§Ğ¦6öç7B÷7BÒ†Vçc¢VçbÂFƒ¢7G&–ærÂ&öG“¢Væ¶æ÷vâ’Óâ°¢WfW'–öæU6–E&VG’†VçbÂF‚“°¢&WGW&â&u÷7B†VçbÂF‚Â&öG’“°§Ó° ¦&Vf÷&TÆÂ‚‚’Óâ°¢òòF†RÆFf÷&Òw2†–&W&æF–öâ–ær÷öær—"Â'6VçB÷WG6–FRv÷&¶W&@¢†vÆö&ÅF†—22&V6÷&CÇ7G&–ærÂVæ¶æ÷vãâ’åvV%6ö6¶WE&WVW7E&W7öç6U—"óóÒ6Æ72°¢6öç7G'V7F÷"€¢&VFöæÇ’&WVW7C¢7G&–ærÀ¢&VFöæÇ’&W7öç6S¢7G&–ærÀ¢’·Ğ¢Ó°§Ò“° ¦FW67&–&R‚uõ5B÷&öö×2rÂ‚’Óâ°¢—B‚v÷Vç2&ööÒv—F†÷WB†æF–ær÷WBç’6VBFö¶VârÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B&W2Òv—B÷7B†VçbÂr÷&öö×2rÂ·Ò“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢6öç7B&öG’Ò†v—B&W2æ§6öâ‚’’2&V6÷&CÇ7G&–ærÂVæ¶æ÷vãã°¢W‡V7B†&öG’’çFôÖF6„ö&¦V7B‡²&ööÔ–C¢w&ööÓrÂ†6S¢vÆö&'’rÒ“°¢W‡V7B‡G—Vöb&öG’æÆö&'•Fö¶Vâ’çFô&R‚w7G&–ærr“°¢W‡V7B†&öG’’ææ÷BçFô†fU&÷W'G’‚w6VG2r“°¢W‡V7B„¥4ôâç7G&–æv–g’†&öG’’’ææ÷BçFôÖF6‚‚÷Fö¶Vã×Â'Fö¶Vâ"ò“°¢W‡V7B†&öG’’ææ÷BçFô†fU&÷W'G’‚w6VVBr“°¢Ò“° ¢—B‚wF†R7&VF÷"vWG2—G2÷vâ6VBFö¶Vâöâ6Æ–ÒÂÆ–¶RWfW'–öæRVÇ6RrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7B6Æ–ÒÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ“°¢W‡V7B†6Æ–Òç7FGW2’çFô&Rƒ#“°¢6öç7B6VBÒ†v—B6Æ–Òæ§6öâ‚’’2²6VC¢çVÖ&W#²Fö¶Vã¢7G&–æs²W&Ã¢7G&–ærÓ°¢W‡V7B‡6VBçFö¶Vâ’çFôÖF6‚‚õÅ7³bÇÒò“°¢W‡V7B‡6VBçW&Â’çFô&R†w73¢òöVFvRæW†×ÆR÷&öö×2òG·&ööÔ–GÓ÷6VCÒG·6VBç6VGÒgFö¶VãÒG·6VBçFö¶VçÖ“°¢Ò“° ¢—B‚væWfW"w&—FW2F†R&ööÒ6VVBFòF†RÆörrÂ7–æ2‚’Óâ°¢6öç7BÆ–æW3¢7G&–æuµÒÒµÓ°¢6öç7B7’Òf’ç7”öâ†6öç6öÆRÂvÆörr’æÖö6´–×ÆVÖVçFF–öâ‚†Æ–æS¢Væ¶æ÷vâ’Óâ²Æ–æW2çW6‚…7G&–ær†Æ–æR’“²Ò“°¢G'’°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÂ&÷D6÷VçC¢Ò“°¢Òf–æÆÇ’°¢7’æÖö6µ&W7F÷&R‚“°¢Ğ¢W‡V7B†Æ–æW2ç6öÖR‚†Â’ÓâÂæ–æ6ÇVFW2‚w&ööÒæ–æ—Br’’’çFô&R‡G'VR“°¢f÷"†6öç7BÆ–æRöbÆ–æW2’W‡V7B„¥4ôâç'6R†Æ–æR’’ææ÷BçFô†fU&÷W'G’‚w6VVBr“°¢Ò“°§Ò“° ¦FW67&–&R‚v&WFG&ff–2Æ–Ö—G2æB&—fFRG&–vRrÂ‚’Óâ°¢gFW$V6‚‚‚’Óâf’çVç7GV$ÆÄvÆö&Ç2‚’“° ¢gVæ7F–öâ&WFVçb‚’°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢VçbäD•44õ$EõE$”tUô4„ääTÅô”BÒs#2s°¢VçbäD•44õ$Eô$õEõDô´TâÒv&÷B×FW7Bs°¢Vçbät•D…T%õ$UòÒv÷væW"÷V&Æ–2s°¢Vçbät•D…T%õDô´TâÒvv—F‡V"×FW7Bs°¢6öç7Bv–æF÷w2ÒæWrÖÇ7G&–ærÂçVÖ&W%µÓâ‚“°¢6öç7BÆ–Ö—BÒf’æfâ†7–æ2†'V6¶WC¢7G&–ærÂ&WVW7C¢&WVW7B’Óâ°¢6öç7B²¶W’Âæ÷rÂÆ–Ö—BÂv–æF÷t×2ÒÒv—B&WVW7Bæ§6öâ‚’2²¶W“¢7G&–æs²æ÷s¢çVÖ&W#²Æ–Ö—C¢çVÖ&W#²v–æF÷t×3¢çVÖ&W"Ó°¢6öç7B–BÒG¶'V6¶WGÒòG¶¶W—Ö°¢6öç7B&W7VÇBÒ6öç7VÖR‡v–æF÷w2ævWB†–B’óòµÒÂæ÷rÂÆ–Ö—BÂv–æF÷t×2“°¢v–æF÷w2ç6WB†–BÂ&W7VÇBç7F×2“°¢&WGW&â&W7öç6Ræ§6öâ‡&W7VÇB“°¢Ò“°¢VçbäÄ”Ô•DU"Ò°¢–Dg&öÔæÖS¢ö&¦V7D–BÀ¢vWC¢†–C¢²Fõ7G&–ær‚“¢7G&–ærÒ’Óâ‡²fWF6ƒ¢‡&WVW7C¢&WVW7B’ÓâÆ–Ö—B†–BçFõ7G&–ær‚’Â&WVW7B’Ò’À¢Ò2Væ¶æ÷vâ2Vçe²tÄ”Ô•DU"uÓ°¢&WGW&â²VçbÂÆ–Ö—BÓ°¢Ğ ¢6öç7BfVVF&6²Ò†Vçc¢VçbÂ6Æ–VçBÒÂ&öG“¢Væ¶æ÷vâÒ²¶–æC¢v'VrrÂF—FÆS¢wBrÂ&öG“¢vF–væ÷7F–2rÒ’Óà¢6ÆÂ†VçbÂröfVVF&6²rÂ²ÖWF†öC¢uõ5BrÂ†VFW'3¢²t4bÔ6öææV7F–ærÔ•s¢“"ãã"âG¶6Æ–VçGÖÒÂ&öG“¢¥4ôâç7G&–æv–g’†&öG’’Ò“° ¢—B‚w6VæG2F†R&W÷'BöæÇ’Fò7FfbæB&WGW&ç2&V6V—Bv—F†÷WBÆ–æ²rÂ7–æ2‚’Óâ°¢6öç7B²VçbÒÒ&WFVçb‚“°¢6öç7BW‡FW&æÂÒf’æfâ†7–æ2…÷W&Ã¢7G&–ærÂö–æ—C¢&WVW7D–æ—B’Óâ&W7öç6Ræ§6öâ‡²–C¢s“ƒscSC3#“ƒscSC3"rÒ’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂW‡FW&æÂ“°¢6öç7B&W2Òv—BfVVF&6²†VçbÂÂ²¶–æC¢v'VrrÂF—FÆS¢wBrÂ7VÖÖ'“¢sÄ#3ârÂ&öG“¢vF–væ÷7F–2rÒ“°¢W‡V7B†v—B&W2æ§6öâ‚’’çFôWVÂ‡²G&–vT–C¢s“ƒscSC3#“ƒscSC3"rÒ“°¢W‡V7B†W‡FW&æÂ’çFô†fT&VVä6ÆÆVEF–ÖW2ƒ“°¢W‡V7B†W‡FW&æÂ’çFô†fT&VVä6ÆÆVEv—F‚‚v‡GG3¢òöF—66÷&Bæ6öÒö’÷cö6†ææVÇ2ó#2öÖW76vW2rÂW‡V7Bæö&¦V7D6öçF–æ–ær‡²ÖWF†öC¢uõ5BrÒ’“°¢6öç7Bf÷&ÒÒW‡FW&æÂæÖö6²æ6ÆÇ5³Ò³Òæ&öG’2f÷&ÔFF°¢W‡V7B„¥4ôâç'6R†f÷&ÒævWB‚w–ÆöEö§6öâr’27G&–ær’’çFôÖF6„ö&¦V7B‡²ÆÆ÷vVEöÖVçF–öç3¢²'6S¢µÒÒÂfÆw3¢BÒ“°¢W‡V7B†v—B†f÷&ÒævWB‚vf–ÆW5³Òr’2f–ÆR’çFW‡B‚’’çFô6öçF–â‚vF–væ÷7F–2r“°¢Ò“° ¢—B‚vf–Ç26Æ÷6VBv†VâF†RG&–vR6†ææVÂ—2V&Æ–2–çFVw&F–öâFW7F–æF–öârÂ7–æ2‚’Óâ°¢6öç7B²VçbÒÒ&WFVçb‚“°¢VçbäD•44õ$Eôdõ%TÕô4„ääTÅô”BÒVçbäD•44õ$EõE$”tUô4„ääTÅô”C°¢6öç7BW‡FW&æÂÒf’æfâ‚“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂW‡FW&æÂ“°¢W‡V7B‚†v—BfVVF&6²†Vçb’’ç7FGW2’çFô&RƒS“°¢W‡V7B†W‡FW&æÂ’ææ÷BçFô†fT&VVä6ÆÆVB‚“°¢Ò“° ¢—B‚vÆ–Ö—G2fVVF&6²7&÷726Æ–VçG2ÂæB–çfÆ–B&W÷'G2ÆVfRF†R6†&VBV÷FVçF÷V6†VBrÂ7–æ2‚’Óâ°¢6öç7B²VçbÂÆ–Ö—BÒÒ&WFVçb‚“°¢6öç7BW‡FW&æÂÒf’æfâ†7–æ2‚’Óâ&W7öç6Ræ§6öâ‡²–C¢s“ƒrrÒ’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂW‡FW&æÂ“°¢W‡V7B‚†v—BfVVF&6²†VçbÂÂ·Ò’’ç7FGW2’çFô&RƒC“°¢W‡V7B†Æ–Ö—BæÖö6²æ6ÆÇ2æÖ‚…¶'V6¶WEÒ’Óâ'V6¶WB’’çFôWVÂ…²w÷7BÖfVVF&6²uÒ“°¢6öç7B&W÷'G2Òv—B&öÖ—6RæÆÂ„'&’æg&öÒ‡²ÆVæwFƒ¢32ÒÂ…òÂ’’ÓâfVVF&6²†VçbÂ’²’’“°¢W‡V7B‡&W÷'G2æf–ÇFW"‚‡&W2’Óâ&W2ç7FGW2ÓÓÒ#’’çFô†fTÆVæwF‚ƒ3“°¢W‡V7B‡&W÷'G2æf–ÇFW"‚‡&W2’Óâ&W2ç7FGW2ÓÓÒC#’’’çFô†fTÆVæwF‚ƒ2“°¢W‡V7B†W‡FW&æÂ’çFô†fT&VVä6ÆÆVEF–ÖW2ƒ3“°¢Ò“° ¢—B‚v&÷VæG2&ööÒ7&VF–öâ7&÷726Æ–VçG2&Vf÷&R–ç7FçF–F–ær&ööÒrÂ7–æ2‚’Óâ°¢6öç7B²VçbÒÒ&WFVçb‚“°¢6öç7B&öö×2Òv—B&öÖ—6RæÆÂ„'&’æg&öÒ‡²ÆVæwFƒ¢c2ÒÂ…òÂ’’Óâ6ÆÂ†VçbÂr÷&öö×2rÂ°¢ÖWF†öC¢uõ5BrÂ†VFW'3¢²t4bÔ6öææV7F–ærÔ•s¢“"ãã"âG¶’²ÖÒÂ&öG“¢w·ÒrÀ¢Ò’’“°¢W‡V7B‡&öö×2æf–ÇFW"‚‡&W2’Óâ&W2ç7FGW2ÓÓÒ#’’çFô†fTÆVæwF‚ƒc“°¢W‡V7B‡&öö×2æf–ÇFW"‚‡&W2’Óâ&W2ç7FGW2ÓÓÒC#’’’çFô†fTÆVæwF‚ƒ2“°¢W‡V7B‡&öö×4öbævWB†Vçb“òç6—¦R’çFô&Rƒc“°¢Ò“°§Ò“° ¦FW67&–&R‚uõ5B÷&öö×2ó¦–Bö6Æ–Òv—F‚7FVBFV6¶Æ—7BrÂ‚’Óâ°¢ò¢¢Æ–Ö—FW"F†B&V6÷&G2V6‚'V6¶WB—B—26¶VB&÷WBæB&VgW6W2FVç–â¢ğ¢gVæ7F–öâÆ–Ö—FVDVçb†FVç“¢7G&–ær’°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B6¶VC¢7G&–æuµÒÒµÓ°¢VçbäÄ”Ô•DU"Ò°¢–Dg&öÔæÖS¢†æÖS¢7G&–ær’Óâö&¦V7D–B†æÖR’À¢vWC¢†–C¢²Fõ7G&–ær‚“¢7G&–ærÒ’Óâ‡°¢fWF6ƒ¢7–æ2‚’Óâ°¢6¶VBçW6‚†–BçFõ7G&–ær‚’“°¢&WGW&â&W7öç6Ræ§6öâ†–BçFõ7G&–ær‚’ÓÓÒFVç’ò²ö³¢fÇ6RÂ7F×3¢µÒÂ&WG'”gFW$×3¢cóÒ¢²ö³¢G'VRÂ7F×3¢µÒÒ“°¢ÒÀ¢Ò’À¢Ò2Væ¶æ÷vâ2Vçe²tÄ”Ô•DU"uÓ°¢&WGW&â²VçbÂ6¶VBÓ°¢Ğ ¢—B‚w7VæG2F†R6ÖR'VFvWB2õ5BöFV6·2÷&W6öÇfRrÂ7–æ2‚’Óâ°¢6öç7B²VçbÂ6¶VBÒÒÆ–Ö—FVDVçb‚w÷7BÖFV6·2×&W6öÇfRr“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7BÆ–Ö—FVBÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6¶Æ—7EFW‡C¢sf÷&W7BrÒ“°¢W‡V7B†Æ–Ö—FVBç7FGW2’çFô&RƒC#’“°¢W‡V7B†6¶VB’çFô6öçF–â‚w÷7BÖFV6·2×&W6öÇfRr“°¢òòF†R&VgW6VB6ÆÂ6Bæö&öG¢6öç7BÆö&'’Ò†v—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’’2²ö67Wæ7“¢²ö67W–VC¢&ööÆVâÕµÒÓ°¢W‡V7B†Æö&'’æö67Wæ7’æWfW'’‚‡2’Óâ2æö67W–VB’’çFô&R‡G'VR“°¢Ò“° ¢—B‚v6Æ–Òv—F†÷WBFV6¶Æ—7BFöW2æ÷BF÷V6‚F†B'VFvWBrÂ7–æ2‚’Óâ°¢6öç7B²VçbÂ6¶VBÒÒÆ–Ö—FVDVçb‚w÷7BÖFV6·2×&W6öÇfRr“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7B6Æ–ÒÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò“°¢W‡V7B†6Æ–Òç7FGW2’çFô&Rƒ#“°¢W‡V7B†6¶VB’ææ÷BçFô6öçF–â‚w÷7BÖFV6·2×&W6öÇfRr“°¢Ò“°§Ò“° ¦FW67&–&R‚uõ5B÷&VÆV6RrÂ‚’Óâ°¢gFW$V6‚‚‚’Óâf’çVç7GV$ÆÄvÆö&Ç2‚’“° ¢—B‚v—2&VgW6VBv†Vâ—B6ÖRF‡&÷Vv‚F†RvW2&÷‡“¢öæÇ’4’ææ÷Væ6W2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒ²ââæÖVÖ÷'”Vçb‚’Ât•D…T%õDô´Tã¢vv‡÷FW7BrÂt•D…T%õ$Uó¢vFæ–VÂö×Fr×'VææW"rÂD•44õ$Eô$õEõDô´Tã¢v&÷E÷FW7BrÂD•44õ$Eôäõd”DDU5ô4„ääTÅô”C¢srÓ°¢6öç7BfWF6…7’Òf’æfâ†7–æ2‚’ÓâæWr&W7öç6R‚w·Òr’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂfWF6…7’“°¢6öç7B&W2Òv—B6ÆÂ†VçbÂr÷&VÆV6RrÂ°¢ÖWF†öC¢uõ5BrÀ¢†VFW'3¢²t6öçFVçBÕG—Rs¢vÆ–6F–öâö§6öârÂu‚ÔÖW6òÕf–s¢wvW2rÒÀ¢&öG“¢¥4ôâç7G&–æv–g’‡²fW'6–öã¢s’ã’ã’rÂ6–æ6S¢s##bÓÓC££ã¢rÂ†–v†Æ–v‡G3¢²wVÇVW"6ö—6uÒÒ’À¢Ò“°¢W‡V7B‡&W2ç7FGW2’çFô&RƒCB“°¢W‡V7B†fWF6…7’’ææ÷BçFô†fT&VVä6ÆÆVB‚“°¢Ò“° ¢6öç7Bææ÷Væ6–ærÒ††VFW'3¢&V6÷&CÇ7G&–ærÂ7G&–æsâ’Óâ‡°¢ÖWF†öC¢uõ5BrÀ¢†VFW'3¢²t6öçFVçBÕG—Rs¢vÆ–6F–öâö§6öârÂââæ†VFW'2ÒÀ¢&öG“¢¥4ôâç7G&–æv–g’‡²fW'6–öã¢s’ã’ã’rÂ6–æ6S¢s##bÓÓC££ã¢rÂ†–v†Æ–v‡G3¢²wVÇVW"6ö—6uÒÒ’À¢Ò“°¢6öç7B&VÆV6TVçbÒ†W‡G&¢'F–ÃÄVçcâÒ·Ò“¢VçbÓâ‡°¢ââæÖVÖ÷'”Vçb‚’À¢TDtUõ$õ…•õ4T5$UC¢w367&WBrÀ¢t•D…T%õDô´Tã¢vv‡÷FW7BrÀ¢t•D…T%õ$Uó¢vFæ–VÂö×Fr×'VææW"rÀ¢D•44õ$Eô$õEõDô´Tã¢v&÷E÷FW7BrÀ¢D•44õ$Eôäõd”DDU5ô4„ääTÅô”C¢srÀ¢ââæW‡G&À¢Ò“° ¢—B‚v—2&VgW6VBv—F‚öæÇ’F†R&÷‡’6V7&WBæBæòÖ&¶W"Â2âöÆFW"vW2&÷‡’f÷'v&G2—BrÂ7–æ2‚’Óâ°¢6öç7BfWF6…7’Òf’æfâ†7–æ2‚’ÓâæWr&W7öç6R‚w·Òr’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂfWF6…7’“°¢6öç7B&W2Òv—B6ÆÂ‡&VÆV6TVçb‡²$TÄT4Uõ4T5$UC¢w#6ÆV6RrÒ’Âr÷&VÆV6RrÂææ÷Væ6–ær‡²u‚ÔÖW6òÕ&÷‡’Õ6V7&WBs¢w367&WBrÒ’“°¢W‡V7B‡&W2ç7FGW2’çFô&RƒC“°¢W‡V7B†fWF6…7’’ææ÷BçFô†fT&VVä6ÆÆVB‚“°¢Ò“° ¢—B‚v—2&VgW6VBv†–ÆRF†Rv÷&¶W"†2æò&VÆV6R6V7&WBÂv†FWfW"F†R6ÆÆW"6VæG2rÂ7–æ2‚’Óâ°¢6öç7BfWF6…7’Òf’æfâ†7–æ2‚’ÓâæWr&W7öç6R‚w·Òr’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂfWF6…7’“°¢6öç7B&W2Òv—B6ÆÂ€¢&VÆV6TVçb‚’À¢r÷&VÆV6RrÀ¢ææ÷Væ6–ær‡²u‚ÔÖW6òÕ&÷‡’Õ6V7&WBs¢w367&WBrÂu‚ÔÖW6òÕ&VÆV6RÕ6V7&WBs¢w367&WBrÒ’À¢“°¢W‡V7B‡&W2ç7FGW2’çFô&RƒC“°¢W‡V7B†fWF6…7’’ææ÷BçFô†fT&VVä6ÆÆVB‚“°¢Ò“° ¢—B‚vææ÷Væ6W2v†Vâ4’6VæG2—G2÷vâ&VÆV6R6V7&WBrÂ7–æ2‚’Óâ°¢6öç7BfWF6…7’Òf’æfâ†7–æ2‚’ÓâæWr&W7öç6R‚w·Òr’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂfWF6…7’“°¢6öç7B&W2Òv—B6ÆÂ€¢&VÆV6TVçb‡²$TÄT4Uõ4T5$UC¢w#6ÆV6RrÒ’À¢r÷&VÆV6RrÀ¢ææ÷Væ6–ær‡²u‚ÔÖW6òÕ&÷‡’Õ6V7&WBs¢w367&WBrÂu‚ÔÖW6òÕ&VÆV6RÕ6V7&WBs¢w#6ÆV6RrÒ’À¢“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢W‡V7B†v—B&W2æ§6öâ‚’’çFôÖF6„ö&¦V7B‡²ææ÷Væ6VC¢G'VRÒ“°¢Ò“° ¢—B‚w7F–ÆÂææ÷Væ6W2v—F‚66W72¥uB6öæf–wW&VB(	B4’†2æòÆ–W"6W76–öârÂ7–æ2‚’Óâ°¢6öç7BfWF6…7’Òf’æfâ†7–æ2‚’ÓâæWr&W7öç6R‚w·Òr’“°¢f’ç7GV$vÆö&Â‚vfWF6‚rÂfWF6…7’“°¢6öç7B&W2Òv—B6ÆÂ€¢&VÆV6TVçb‡°¢$TÄT4Uõ4T5$UC¢w#6ÆV6RrÀ¢44U55õDTÕôDôÔ”ã¢vÖW6òæ6Æ÷VFfÆ&V66W72æ6öÒrÀ¢44U55ôTC¢vVBÖg&öÒ×vW2ÖrÀ¢Ò’À¢r÷&VÆV6RrÀ¢ææ÷Væ6–ær‡²u‚ÔÖW6òÕ&÷‡’Õ6V7&WBs¢w367&WBrÂu‚ÔÖW6òÕ&VÆV6RÕ6V7&WBs¢w#6ÆV6RrÒ’À¢“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢W‡V7B†v—B&W2æ§6öâ‚’’çFôÖF6„ö&¦V7B‡²ææ÷Væ6VC¢G'VRÒ“°¢Ò“°§Ò“° ¦FW67&–&R‚ttUB÷&öö×2ó¦–Bö'BrÂ‚’Óâ°¢—B‚vç7vW'2F†R6VBFö¶VâÂæ÷BF†RÆö&'’Fö¶VâWfW'–öæR6†&W2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7B6VBÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’’2²6VC¢çVÖ&W#²Fö¶Vã¢7G&–ærÓ°¢6öç7B'”Æö&'’Òv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÒö'CöÆö&'“ÒG¶Æö&'•Fö¶VçÖ“°¢W‡V7B†'”Æö&'’ç7FGW2’çFô&RƒC2“°¢6öç7B'•6VBÒv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÒö'C÷6VCÒG·6VBç6VGÒgFö¶VãÒG·6VBçFö¶VçÖ“°¢W‡V7B†'•6VBç7FGW2’çFô&Rƒ#“°¢òòæòFV6²–6¶VB–WC¢æò'BFò6VæBæBæòFö¶Vç2÷"6÷VçFW'2Fò7VvvW7@¢W‡V7B†v—B'•6VBæ§6öâ‚’’çFôWVÂ‡²'C¢·ÒÂ'D&6³¢·ÒÂ&–çD'C¢·ÒÂ&–çD'D&6³¢·ÒÂFö¶Vç3¢µÒÂVÖ&ÆV×3¢µÒÂ6÷VçFW'3¢µÒÒ“°¢6öç7Bw&öæu6VBÒv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÒö'C÷6VCÒG²‡6VBç6VB²’RGÒgFö¶VãÒG·6VBçFö¶VçÖ“°¢W‡V7B‡w&öæu6VBç7FGW2’çFô&RƒC2“°¢Ò“°§Ò“° §G—R6VFVBÒ²6VC¢çVÖ&W#²Fö¶Vã¢7G&–æs²W&Ã¢7G&–ærÓ° ¢ò¢¢†æB×Æ–VBF&ÆRv—F‚æV÷ÆRöâ6FÆörFV6·2ÂÇ&VG’7F'FVBâ¢ğ¦7–æ2gVæ7F–öâ7F'FVEF&ÆR†Vçc¢VçbÂã¢çVÖ&W"’°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7B6VG3¢6VFVEµÒÒµÓ°¢f÷"†ÆWB’Ò²’Âã²’²²’6VG2çW6‚‚†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢’Ò’’æ§6öâ‚’’26VFVB“°¢6öç7B7F'BÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÂÆ“¢wF&ÆRrÒ“°¢W‡V7B‡7F'Bç7FGW2’çFô&Rƒ#“°¢&WGW&â²&ööÔ–BÂÆö&'•Fö¶VâÂ6VG2Ó°§Ğ ¢ò¢¢vÖR6ö6¶WG2F†RÆFf÷&Ò†öÆG2f÷"F†R&ööÒÂöæRW"6VBÂ2–bV6‚†B6öææV7FVBâ¢ğ¦gVæ7F–öâvÖU6ö6¶WG2†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂ6VG3¢çVÖ&W%µÒ“¢f¶U6ö6¶WEµÒ°¢6öç7B²7FFRÒÒ&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’°¢6öç7BÖFRÒ6VG2æÖ‚‡6VB’ÓâæWrf¶U6ö6¶WB‡²¶–æC¢vvÖRrÂ6VBÒ’“°¢7FFRç6ö6¶WG2çW6‚‚ââæÖFR“°¢&WGW&âÖFS°§Ğ §G—R&W6Væ6T×6rÒ²G—S¢w&W6Væ6Rs²v“¢çVÖ&W%µÓ²6–æ6S¢&V6÷&CÇ7G&–ærÂçVÖ&W#âÓ°¦6öç7B&W6Væ6W2Ò‡w3¢f¶U6ö6¶WB’Óâw2ç6VçBæf–ÇFW"‚†Ò“¢Ò—2&W6Væ6T×6rÓâ†Ò2²G—Só¢7G&–ærÒ’çG—RÓÓÒw&W6Væ6Rr“° ¦FW67&–&R‚uõ5B÷&öö×2ó¦–Bö6Æ–ÒgFW"F†R7F'BrÂ‚’Óâ°¢—B‚v6fVBFö¶VâvöW2&6²Fò—G26VC²æòFö¶Vâ—2FöÆBF†RvÖR7F'FVBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7B&6²Òv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VG5³ÒçFö¶VâÒ“°¢W‡V7B†&6²ç7FGW2’çFô&Rƒ#“°¢W‡V7B†v—B&6²æ§6öâ‚’’çFôÖF6„ö&¦V7B‡²6VC¢ÂFö¶Vã¢6VG5³ÒçFö¶VâÂ†6S¢wÆ––ærrÂW&Ã¢6VG5³ÒçW&ÂÒ“° ¢6öç7Bg&W6‚Òv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ“°¢W‡V7B†g&W6‚ç7FGW2’çFô&RƒC’“°¢W‡V7B†v—Bg&W6‚æ§6öâ‚’’çFôWVÂ‡²W'&÷#¢w7F'FVBrÒ“°¢Ò“° ¢—B‚wF¶V÷fW"&÷FFW2F†R6VBFö¶VâÂG&÷2—G2öÆB6ö6¶WBv—F‚CC’æBFVÆÇ2F†R&W7BöbF†RF&ÆRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7B·w3Âw3ÒÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³ÂÒ“° ¢6öç7B&W2Òv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂF¶V÷fW#¢G'VRÒ“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢6öç7BF¶VâÒ†v—B&W2æ§6öâ‚’’26VFVC°¢W‡V7B‡F¶Vâç6VB’çFô&Rƒ“°¢W‡V7B‡F¶VâçFö¶Vâ’ææ÷BçFô&R‡6VG5³ÒçFö¶Vâ“°¢W‡V7B‡F¶VâçW&Â’çFô&R†w73¢òöVFvRæW†×ÆR÷&öö×2òG·&ööÔ–GÓ÷6VCÓgFö¶VãÒG·F¶VâçFö¶VçÖ“° ¢W‡V7B‡w3æ6Æ÷6VB’çFôWVÂ‡²6öFS¢CC’Â&V6öã¢w&WÆ6VBrÒ“°¢W‡V7B‡w3ç6VçB’çFô6öçF–äWVÂ‡²G—S¢w6VE&V6Æ–ÖVBrÂ6VC¢Ò“°¢W‡V7B‡w3ç6VçB’çFôWVÂ…µÒ“° ¢òòF†RöÆB'&÷w6W"w2Fö¶VâæòÆöævW"†öÆG2F†R6V@¢6öç7B7FÆRÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VG5³ÒçFö¶VâÒ“°¢W‡V7B†v—B7FÆRæ§6öâ‚’’çFôWVÂ‡²W'&÷#¢w7F'FVBrÒ“°¢6öç7BWw&FRÒv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓ÷6VCÓgFö¶VãÒG·6VG5³ÒçFö¶VçÖÂ²†VFW'3¢²Ww&FS¢wvV'6ö6¶WBrÒÒ“°¢W‡V7B‡Ww&FRç7FGW2’çFô&RƒC2“°¢Ò“° ¢—B‚w&VgW6W2F¶V÷fW"öb6VBF†B—2æ÷BW'6öâBF†RF&ÆRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7B&W2Òv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢2ÂF¶V÷fW#¢G'VRÒ“°¢W‡V7B‡&W2ç7FGW2’çFô&RƒC“°¢Ò“° ¢—B‚wF†R–çf—FR6VW2v†ò6—G2v†W&R–âF†R'Vææ–ærvÖRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢vÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³Ò“°¢6öç7BÆö&'’Ò†v—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’’2²vÖS¢Væ¶æ÷våµÒÓ°¢W‡V7B†Æö&'’ævÖR’çFôWVÂ…°¢W‡V7Bæö&¦V7D6öçF–æ–ær‡²6VC¢Â&÷C¢fÇ6RÂÆ÷7C¢fÇ6RÂ6öææV7FVC¢G'VRÂv•6–æ6S¢çVÆÂÒ’À¢W‡V7Bæö&¦V7D6öçF–æ–ær‡²6VC¢Â&÷C¢fÇ6RÂÆ÷7C¢fÇ6RÂ6öææV7FVC¢fÇ6RÂv•6–æ6S¢çVÆÂÒ’À¢Ò“°¢Ò“°§Ò“° ¦FW67&–&R‚v7FVBFV6¶Æ—7B7F–ÆÂ&W6öÇf–ærv†VâF†R&ööÒ6†ævW2rÂ‚’Óâ°¢6öç7B÷&–v–âÒóƒóóó°¢6öç7B7F÷&VDÖWFÒ†Vçc¢VçbÂ&ööÔ–C¢7G&–ær’Óâ&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’ç7FFRæFFævWB‚vÖWFr’2&ööÔÖWF° ¢ò¢ ¢¢CF†B¶æ÷w2öæR–çfVçFVB6&BæB†öÆG2F†RæÖRÆöö·WVçF–À¢¢&VÆV6R‚–²&V6†VF6WGFÆW2öæ6R6Æ–Ò—2v—F–æröâ—Bà¢¢ğ¢gVæ7F–öâ6Æ÷t6&G2†Vçc¢Vçb’°¢ÆWB&VÆV6R¢‚’Óâfö–C°¢ÆWB'&—fVB¢‚’Óâfö–C°¢6öç7BvFRÒæWr&öÖ—6SÇfö–Câ‚‡"’Óâ²&VÆV6RÒ#²Ò“°¢6öç7B&V6†VBÒæWr&öÖ—6SÇfö–Câ‚‡"’Óâ²'&—fVBÒ#²Ò“°¢6öç7B6&BÒ²÷&6ÆT–C¢v†&&÷"ÖÆçFW&ârÂæÖS¢t†&&÷"ÆçFW&ârÂf6W3¢·²æÖS¢t†&&÷"ÆçFW&ârÂG—W3¢²t'F–f7BuÒÂ7V'G—W3¢µÒÂ7WW'G—W3¢µÒÂG—TÆ–æS¢t'F–f7BrÕÒÓ°¢G—R7F×BÒ²7Ã¢7G&–æs²&w3¢Væ¶æ÷våµÒÓ°¢6öç7BÖ¶RÒ‡7Ã¢7G&–ærÂ&w3¢Væ¶æ÷våµÒ“¢7F×Bb²&–æC¢‚ââææW‡C¢Væ¶æ÷våµÒ’Óâ7F×BÒÓâ‡²7ÂÂ&w2Â&–æC¢‚ââææW‡B’ÓâÖ¶R‡7ÂÂæW‡B’Ò“°¢Vçbä4$E5ôD"Ò°¢&W&S¢‡7Ã¢7G&–ær’ÓâÖ¶R‡7ÂÂµÒ’À¢&F6ƒ¢7–æ2‡7F×G3¢7F×EµÒ’Óâ°¢–b‚7F×G5³Óòç7Âæ–æ6ÇVFW2‚v6&EöæÖW2r’’&WGW&â7F×G2æÖ‚‚’Óâ‡²&W7VÇG3¢µÒÒ’“°¢'&—fVB‚“°¢v—BvFS°¢6öç7B&÷rÒ²÷&6ÆUö–C¢6&Bæ÷&6ÆT–BÂæÖS¢6&BææÖRÂFVf–æ—F–öåö§6öã¢¥4ôâç7G&–æv–g’†6&B’Â'C¢çVÆÂÂ'Eö&6³¢çVÆÂÓ°¢&WGW&â7F×G2æÖ‚‡2’Óâ‡²&W7VÇG3¢2æ&w5³ÒÓÓÒv†&&÷"ÆçFW&ârò·&÷uÒ¢µÒÒ’“°¢ÒÀ¢Ò2Væ¶æ÷vâ2CFF&6S°¢&WGW&â²&VÆV6RÂ&V6†VBÓ°¢Ğ ¢gFW$V6‚‚‚’Óâf’çW6U&VÅF–ÖW'2‚’“° ¢—B‚v7F'BGW&–ærF†Rv—Bç7vW'2v—F‚F†R6Æ–ÖçEÂw2÷vâvÖR6VBæBFö¶VâæBw&—FW2æòFV6²rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B6&G2Ò6Æ÷t6&G2†Vçb“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢òòÆö&'’6VG2æB26²–çFòvÖR6VG2æB¢Æö&'’6VB—2æw2vÖR6VBgFW'v&G0¢6öç7B¦VâÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢6öç7BæÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢2ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC° ¢6öç7BVæF–ærÒ÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂFV6¶Æ—7EFW‡C¢s†&&÷"ÆçFW&ârÒ“°¢v—B6&G2ç&V6†VC°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÂ&÷D6÷VçC¢Ò’’ç7FGW2’çFô&Rƒ#“°¢W‡V7B‡7F÷&VDÖWF†VçbÂ&ööÔ–B’ç6VDÖ’çFôWVÂ‡²ss¢Âs2s¢Ò“°¢6&G2ç&VÆV6R‚“° ¢6öç7B&W2Òv—BVæF–æs°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢6öç7B&öG’Òv—B&W2æ§6öâ‚“°¢W‡V7B†&öG’’çFôÖF6„ö&¦V7B‡²6VC¢ÂFö¶Vã¢¦VâçFö¶VâÂ†6S¢wÆ––ærrÒ“°¢W‡V7B„¥4ôâç7G&–æv–g’†&öG’’’ææ÷BçFô6öçF–â†æçFö¶Vâ“°¢6öç7BÖWFÒ7F÷&VDÖWF†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFæFV6µ–6·2’çFôWVÂ‡²ss¢Âss¢Ò“°¢W‡V7B†ÖWFæ7W7FöÔFV6·2’çFôWVÂ‡·Ò“°¢Ò“° ¢—B‚v–â67&—FVB&ööÒv†W&R&÷G2f–ÆÂF†RV×G’6VG2ÂF†R6Æ–ÖçB¶VW2F†R6ÖR6VBçVÖ&W"rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B6&G2Ò6Æ÷t6&G2†Vçb“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7BæÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢6öç7B¦VâÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC° ¢6öç7BVæF–ærÒ÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂFV6¶Æ—7EFW‡C¢s†&&÷"ÆçFW&ârÒ“°¢v—B6&G2ç&V6†VC°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÒ’’ç7FGW2’çFô&Rƒ#“°¢W‡V7B‡7F÷&VDÖWF†VçbÂ&ööÔ–B’æ&÷E6VG2’çFôWVÂ…³"Â5Ò“°¢6&G2ç&VÆV6R‚“° ¢6öç7B&W2Òv—BVæF–æs°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢6öç7B&öG’Òv—B&W2æ§6öâ‚“°¢W‡V7B†&öG’’çFôÖF6„ö&¦V7B‡²6VC¢ÂFö¶Vã¢¦VâçFö¶VâÂ†6S¢wÆ––ærrÒ“°¢W‡V7B„¥4ôâç7G&–æv–g’†&öG’’’ææ÷BçFô6öçF–â†æçFö¶Vâ“°¢6öç7BÖWFÒ7F÷&VDÖWF†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFæFV6µ–6·2’çFôWVÂ‡²ss¢Âss¢Ò“°¢W‡V7B†ÖWFæ7W7FöÔFV6·2’çFôWVÂ‡·Ò“°¢Ò“° ¢—B‚v6VBG&÷VBæBF¶Vâ'’6öÖVöæRVÇ6RÖVçv†–ÆR—2&VgW6VBÂv—F‚æö&öG’VÇ6UÂw2Fö¶VârÂ7–æ2‚’Óâ°¢f’çW6Tf¶UF–ÖW'2‚“°¢f’ç6WE7—7FVÕF–ÖR†÷&–v–â“°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B6&G2Ò6Æ÷t6&G2†Vçb“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ° ¢6öç7BVæF–ærÒ÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6¶Æ—7EFW‡C¢s†&&÷"ÆçFW&ârÒ“°¢v—B6&G2ç&V6†VC°¢òòF†R6Æ–Òw2CR×6V6öæB&W6W'fF–öâÆ6W3²F†RæW‡B&WVW7BG&÷2—BæBæ6—G2F†W&P¢f’ç6WE7—7FVÕF–ÖR†÷&–v–â²CUó“°¢6öç7BæÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢W‡V7B†æç6VB’çFô&Rƒ“°¢6&G2ç&VÆV6R‚“° ¢6öç7B&W2Òv—BVæF–æs°¢W‡V7B‡&W2ç7FGW2’çFô&RƒC’“°¢6öç7B&öG’Òv—B&W2æ§6öâ‚“°¢W‡V7B†&öG’’çFôWVÂ‡²W'&÷#¢wF¶VârÒ“°¢W‡V7B„¥4ôâç7G&–æv–g’†&öG’’’ææ÷BçFô6öçF–â†æçFö¶Vâ“°¢6öç7BÖWFÒ7F÷&VDÖWF†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFçFö¶Vç5²suÒ’çFô&R†æçFö¶Vâ“°¢W‡V7B†ÖWFæFV6µ–6·2’çFôWVÂ‡²ss¢Ò“°¢W‡V7B†ÖWFæ7W7FöÔFV6·2’çFôWVÂ‡·Ò“°¢Ò“° ¢—B‚v6VBG&÷VBÖVçv†–ÆRF†Bæö&öG’Föö²6—G2F†R6Æ–ÖçB&6²F÷vârÂ7–æ2‚’Óâ°¢f’çW6Tf¶UF–ÖW'2‚“°¢f’ç6WE7—7FVÕF–ÖR†÷&–v–â“°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B6&G2Ò6Æ÷t6&G2†Vçb“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ° ¢6öç7BVæF–ærÒ÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6¶Æ—7EFW‡C¢s†&&÷"ÆçFW&ârÒ“°¢v—B6&G2ç&V6†VC°¢f’ç6WE7—7FVÕF–ÖR†÷&–v–â²CUó“°¢òòç’&WVW7BG&÷2F†RÆ6VB&W6W'fF–öâæB&÷FFW2F†R6VBw2Fö¶Và¢W‡V7B‚†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’ç7FGW2’çFô&Rƒ#“°¢W‡V7B‡7F÷&VDÖWF†VçbÂ&ööÔ–B’æÆ7E6VVâ’çFôWVÂ‡·Ò“°¢6&G2ç&VÆV6R‚“° ¢6öç7B&W2Òv—BVæF–æs°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢6öç7B6VBÒ†v—B&W2æ§6öâ‚’’26VFVBb²†6S¢7G&–ærÓ°¢W‡V7B‡6VB’çFôÖF6„ö&¦V7B‡²6VC¢Â†6S¢vÆö&'’rÒ“°¢6öç7BÖWFÒ7F÷&VDÖWF†VçbÂ&ööÔ–B“°¢W‡V7B‡6VBçFö¶Vâ’çFô&R†ÖWFçFö¶Vç5²suÒ“°¢W‡V7B†ÖWFæ7W7FöÔFV6·5²suÓòæÆ—7Bæ6&G2’çFôWVÂ…·²÷&6ÆT–C¢v†&&÷"ÖÆçFW&ârÂ6÷VçC¢ÕÒ“°¢òò&W6W'fVBv–âÂ6òF†RæW‡B6Æ–Ò6ææ÷B&R†æFVBF†R6ÖRFö¶Và¢6öç7BÆö&'’Ò†v—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’’2²ö67Wæ7“¢²6VC¢çVÖ&W#²ö67W–VC¢&ööÆVâÕµÒÓ°¢W‡V7B†Æö&'’æö67Wæ7’æf–æB‚‡2’Óâ2ç6VBÓÓÒ“òæö67W–VB’çFô&R‡G'VR“°¢6öç7BæW‡BÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’’26VFVC°¢W‡V7B†æW‡Bç6VB’çFô&Rƒ“°¢W‡V7B†æW‡BçFö¶Vâ’ææ÷BçFô&R‡6VBçFö¶Vâ“°¢Ò“° ¢—B‚v&ööÒF†BW‡—&VBÖVçv†–ÆRç7vW'2CBrÂ7–æ2‚’Óâ°¢f’çW6Tf¶UF–ÖW'2‚“°¢f’ç6WE7—7FVÕF–ÖR†÷&–v–â“°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B6&G2Ò6Æ÷t6&G2†Vçb“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ° ¢6öç7BVæF–ærÒ÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6¶Æ—7EFW‡C¢s†&&÷"ÆçFW&ârÒ“°¢v—B6&G2ç&V6†VC°¢f’ç6WE7—7FVÕF–ÖR†÷&–v–â²CUó²Äô$%•ôTÕE•ôÕ2“°¢W‡V7B‚†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’ç7FGW2’çFô&RƒCB“°¢6&G2ç&VÆV6R‚“° ¢6öç7B&W2Òv—BVæF–æs°¢W‡V7B‡&W2ç7FGW2’çFô&RƒCB“°¢W‡V7B†v—B&W2æ§6öâ‚’’çFôWVÂ‡²W'&÷#¢væò&ööÒrÒ“°¢Ò“°§Ò“° ¦FW67&–&R‚w&W6Væ6Rv†VâvÖR6ö6¶WB6Æ÷6W2rÂ‚’Óâ°¢—B‚w&V6†W2F†R÷F†W'2WfVâv†VâF†Rö&¦V7B§W7Bvö¶Rg&öÒ†–&W&æF–öâv—F‚æò6–æ·2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÒÒv—B7F'FVEF&ÆR†VçbÂ2“°¢6öç7B·w3Âw3Âw3%ÒÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³ÂÂ%Ò“°¢òòF†R6VG26öææV7FVBÂF†VâF†Rö&¦V7B†–&W&æFVC²ÖW76vRv¶W2—Bæ@¢òò&V'V–ÆG2F†R6–æ·2Â6òWfW'’6VB6÷VçG22†f–ær6öææV7FV@¢6öç7Bf—'7BÒv—Bv¶R†VçbÂ&ööÔ–B“°¢v—Bf—'7Bç&ööÒçvV%6ö6¶WDÖW76vR‡w32æWfW"Âvæ÷B§6öâr“°¢v—Bf—'7Bç&ööÒçvV%6ö6¶WD6Æ÷6R‡w3"2æWfW"ÂÂvvöæRrÂG'VR“°¢W‡V7B‡&W6Væ6W2‡w3’æB‚Ó“òæv’’çFôWVÂ…³%Ò“° ¢òò†–&W&æF–öã¢F†R6ö6¶WG27F’ÂF†Rö&¦V7BæB—G26–æ·2vğ¢f—'7Bç7FFRç6ö6¶WG2ç7Æ–6R†f—'7Bç7FFRç6ö6¶WG2æ–æFW„öb‡w3"’Â“°¢6öç7Bvö¶VâÒv—Bv¶R†VçbÂ&ööÔ–B“°¢w3ç6VçBÒµÓ°¢v—Bvö¶Vâç&ööÒçvV%6ö6¶WD6Æ÷6R‡w32æWfW"ÂÂvvöæRrÂG'VR“° ¢6öç7BÆ7BÒ&W6Væ6W2‡w3’æB‚Ó“°¢W‡V7B†Æ7Còæv’’çFôWVÂ…³Â%Ò“°¢W‡V7B„ö&¦V7Bæ¶W—2†Æ7Bç6–æ6R’ç6÷'B‚’’çFôWVÂ…²srÂs"uÒ“°¢òòF†R÷Vâ6ö6¶WBÇ&VG’†BF†R&ö&C¢öæÇ’&W6Væ6RvVçB÷W@¢W‡V7B‡w3ç6VçBæWfW'’‚†Ò’Óâ†Ò2²G—S¢7G&–ærÒ’çG—RÓÓÒw&W6Væ6Rr’’çFô&R‡G'VR“°¢Ò“°§Ò“° §G—R6VçBÒ²G—S¢7G&–æs²æ6†÷'3ó¢&Wv–æDæ6†÷%µÓ²–Có¢çVÖ&W#²÷WF6öÖSó¢7G&–ærÓ°¦6öç7B6VçDöbÒ‡w3¢f¶U6ö6¶WB’Óâw2ç6VçB26VçEµÓ°¦6öç7B†÷7DöbÒ†Ó¢ÖVÖ÷'•&ööÒ’Óâ†Òç&ööÒ2Væ¶æ÷vâ2²†÷7C¢†÷7BÒ’æ†÷7C° ¦FW67&–&R‚w&ööÒÆ–fV7–6ÆRrÂ‚’Óâ°¢ò¢¢F†R6W'fW"VæBöbF†RÆ7BWw&FRÂv†WF†W"÷"æ÷BF†R&ööÒ¶WB—Bâ¢ğ¢ÆWBÆ7E6W'fW#¢f¶U6ö6¶WBÂçVÆÂÒçVÆÃ°¢6öç7B÷&–v–âÒóƒóóó°¢6öç7BÖWFöbÒ†Ó¢ÖVÖ÷'•&ööÒ’ÓâÒç7FFRæFFævWB‚vÖWFr’2&ööÔÖWF°¢6öç7B7W'&VçBÒ†Vçc¢VçbÂ&ööÔ–C¢7G&–ær’Óâ&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’°¢6öç7BBÒ†×3¢çVÖ&W"’Óâf’ç6WE7—7FVÕF–ÖR†÷&–v–â²×2“°¢6öç7BÖW76vRÒ†Ó¢ÖVÖ÷'•&ööÒÂw3¢f¶U6ö6¶WBÂfÇVS¢Væ¶æ÷vâ’ÓâÒç&ööÒçvV%6ö6¶WDÖW76vR‡w22æWfW"Â¥4ôâç7G&–æv–g’‡fÇVR’“°¢6öç7B÷VâÒ7–æ2†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂ6VC¢6VFVB’Óâ°¢6öç7B&W2Òv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓ÷6VCÒG·6VBç6VGÒgFö¶VãÒG·6VBçFö¶VçÖÂ²†VFW'3¢²Ww&FS¢wvV'6ö6¶WBrÒÒ“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ“°¢&WGW&â7W'&VçB†VçbÂ&ööÔ–B’ç7FFRç6ö6¶WG2æB‚Ó’°¢Ó°¢6öç7BÆVfRÒ7–æ2†Ó¢ÖVÖ÷'•&ööÒÂw3¢f¶U6ö6¶WB’Óâ°¢v—BÒç&ööÒçvV%6ö6¶WD6Æ÷6R‡w22æWfW"ÂÂrrÂG'VR“°¢Òç7FFRç6ö6¶WG2ç7Æ–6R†Òç7FFRç6ö6¶WG2æ–æFW„öb‡w2’Â“°¢Ó°¢6öç7BÆö&'’Ò7–æ2†Vçc¢Vçb’Óâ°¢6öç7B7&VFVBÒv—B†v—B÷7B†VçbÂr÷&öö×2rÂ·Ò’’æ§6öâ‚’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢&WGW&â²ââæ7&VFVBÂÓ¢7W'&VçB†VçbÂ7&VFVBç&ööÔ–B’Ó°¢Ó° ¢&Vf÷&TV6‚‚‚’Óâ°¢f’çW6Tf¶UF–ÖW'2‚“°¢Bƒ“°¢òòöæÇ’F†RWw&FRVçfVÆ÷R—2f¶VC²WF‚ÂGF6†ÖVçBÂ&W6Væ6RæBÆ–fV7–6ÆP¢òò'VâF‡&÷Vv‚F†R&VÂ&ööÒ†æFÆW'2Â–æ6ÇVF–ærF†RÖ–BÖ6Æ÷6R6ö6¶WBÆ—7F–ærà¢6öç7BæF—fU&W7öç6RÒ&W7öç6S°¢f’ç7GV$vÆö&Â‚u&W7öç6RrÂ6Æ72W‡FVæG2æF—fU&W7öç6R°¢6öç7G'V7F÷"†&öG“ó¢&öG”–æ—BÂçVÆÂÂ–æ—Có¢&W7öç6T–æ—B’°¢7WW"†&öG’Â–æ—Còç7FGW2ÓÓÒò²ââæ–æ—BÂ7FGW3¢#Ò¢–æ—B“°¢–b†–æ—Còç7FGW2ÓÓÒ’ö&¦V7BæFVf–æU&÷W'G’‡F†—2Âw7FGW2rÂ²fÇVS¢Ò“°¢Ğ¢Ò“°¢f’ç7GV$vÆö&Â‚uvV%6ö6¶WE—"rÂ6Æ72°¢ÒæWrf¶U6ö6¶WB‚“°¢ÒæWrf¶U6ö6¶WB‚“°¢6öç7G'V7F÷"‚’°¢Æ7E6W'fW"ÒF†—5³Ó°¢Ğ¢Ò“°¢Ò“°¢gFW$V6‚‚‚’Óâ°¢f’çW6U&VÅF–ÖW'2‚“°¢f’çVç7GV$ÆÄvÆö&Ç2‚“°¢Ò“° ¢—B‚vW‡—&W2æWfW"×W6VBÆö&'’Bf—fRÖ–çWFW2æBFVÆWFW27F÷&vRöÆ&Ò–FV×÷FVçFÇ’rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²Äô$%•ôTÕE•ôÕ2“°¢B„Äô$%•ôTÕE•ôÕ2Ò“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B‚†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’ç7FGW2’çFô&Rƒ#“°¢B„Äô$%•ôTÕE•ôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&TçVÆÂ‚“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’ç7FGW2’çFô&RƒCB“°¢Ò“° ¢—B‚wv—G2CR6V6öæG2f÷"â–æ—F–Â6Æ–ÒÂ6ÆVç2—Bv—F†÷WB7F—f—G’ÂF†VâW‡—&W2f—fRÖ–çWFW2ÆFW"rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Âæ–6¶æÖS¢tærÒ’’æ§6öâ‚’26VFVC°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&TçVÆÂ‚“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²CUó“°¢BƒCEó““’“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†ÖWFöb†Ò’çFö¶Vç5²suÒ’çFô&R‡6VBçFö¶Vâ“°¢BƒCUó“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†ÖWFöb†Ò’’çFôÖF6„ö&¦V7B‡²Æ7D7F—fTC¢÷&–v–âÂV×G•6–æ6S¢÷&–v–â²CUóÂÆ7E6VVã¢·ÒÂæÖW3¢·ÒÂFV6µ–6·3¢·ÒÒ“°¢W‡V7B†ÖWFöb†Ò’çFö¶Vç5²suÒ’ææ÷BçFô&R‡6VBçFö¶Vâ“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²CUó²Äô$%•ôTÕE•ôÕ2“°¢BƒCUó²Äô$%•ôTÕE•ôÕ2Ò“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFæ†2‚vÖWFr’’çFô&R‡G'VR“°¢BƒCUó²Äô$%•ôTÕE•ôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—B‚wW6W2F†R&VÂ&W6W'fF–öâFVFÆ–æRWfVâv†Vâ6ÆVçWæBF†RW‡—'’Æ&Ò&RFVÆ–VBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ“°¢BƒCUó²Äô$%•ôTÕE•ôÕ2“°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂæ–6¶æÖS¢vÆFRrÒ’’ç7FGW2’çFô&RƒCB“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—B‚w&W6W'fW2F†RF—66öææV7Bw&6S²&Vg&W6†–ær…EEFöW2æ÷BW‡FVæB—B÷"6÷VçB27F—f—G’rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’26VFVC°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢Bƒ¢có“°¢v—BÆVfR†ÒÂw2“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²¢có²Äô$%•ôu$4UôÕ2“°¢Bƒ¢có²#ó“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VBçFö¶VâÂFV6´–æFWƒ¢Ò“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢W‡V7B†ÖWFöb†Ò’æÆö&'”w&6Sòå²suÒ’çFô&R†÷&–v–â²¢có²Äô$%•ôu$4UôÕ2“°¢Bƒ¢có²Äô$%•ôu$4UôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&R†÷&–v–â²¢có²Äô$%•ôu$4UôÕ2“°¢W‡V7B†ÖWFöb†Ò’æÆ7E6VVâ’çFôWVÂ‡·Ò“°¢Ò“° ¢—B‚vÆö&'’&V6öææV7B6æ6VÇ2'6Væ6Rv—F†÷WB&VæWv–ær7F—f—G’ÂæBæWrFW'GW&RvWG2g&W6‚w&6RrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’26VFVC°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢Bƒ“°¢v—BÆVfR†ÒÂw2“°¢Bƒ#ó“°¢6öç7B&6²Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢W‡V7B†ÖWFöb†Ò’’çFôÖF6„ö&¦V7B‡²V×G•6–æ6S¢çVÆÂÂÆ7D7F—fTC¢÷&–v–âÂÆö&'”w&6S¢·ÒÒ“°¢Bƒ3ó“°¢v—BÆVfR†ÒÂ&6²“°¢W‡V7B†ÖWFöb†Ò’æÆö&'”w&6Sòå²suÒ’çFô&R†÷&–v–â²3ó²Äô$%•ôu$4UôÕ2“°¢v—BÒç&ööÒçvV%6ö6¶WD6Æ÷6R†&6²2æWfW"ÂÂrrÂG'VR“°¢W‡V7B†ÖWFöb†Ò’æÆö&'”w&6Sòå²suÒ’çFô&R†÷&–v–â²3ó²Äô$%•ôu$4UôÕ2“°¢Ò“° ¢—B‚v†öÆG2&VÆöF–ær6VBÂ—G2FV6²æB—G2Fö¶Vâf÷"Ö–çWFRÂ7BF†RCR×6V6öæBö67Wæ7’rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7BæÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Âæ–6¶æÖS¢tærÒ’’æ§6öâ‚’26VFVC°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂæ“°¢Bƒ“°¢v—BÆVfR†ÒÂw2“°¢W‡V7B„Äô$%•ôu$4UôÕ2’çFô&Rƒcó“°¢òò6Æ÷r†öæR—27F–ÆÂÆöF–ærF†R²6öÖVöæRVÇ6R6·2f÷"F†B6V@¢Bƒ²Só“°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢Ò’’ç7FGW2’çFô&RƒC’“°¢6öç7B÷F†W"Òv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’26VFVC°¢W‡V7B†÷F†W"ç6VB’ææ÷BçFô&Rƒ“°¢6öç7Bf–WrÒv—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’2²ö67Wæ7“¢²6VC¢çVÖ&W#²ö67W–VC¢&ööÆVâÕµÒÓ°¢W‡V7B‡f–Wræö67Wæ7•³Òæö67W–VB’çFô&R‡G'VR“°¢òòF†R†öæR6öÖW2&6²BS’6V6öæG2v—F‚WfW'—F†–ær—B†@¢Bƒ²S•ó“°¢6öç7B&6²Òv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÒ“°¢W‡V7B†v—B&6²æ§6öâ‚’’çFôÖF6„ö&¦V7B‡²6VC¢ÂFö¶Vã¢æçFö¶VâÂFV6´–æFWƒ¢Ò“°¢v—B÷Vâ†VçbÂ&ööÔ–BÂæ“°¢W‡V7B†ÖWFöb†Ò’ææÖW3òå²suÒ’çFô&R‚tær“°¢Ò“° ¢—B‚vg&VW2F†R6VBöæ6RF†RÖ–çWFR—2÷fW"rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7BæÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’26VFVC°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂæ“°¢Bƒ“°¢v—BÆVfR†ÒÂw2“°¢Bƒ²Äô$%•ôu$4UôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢6öç7BF¶VâÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢Ò’’æ§6öâ‚’26VFVBb²FV6´–æFWƒ¢çVÖ&W"ÂçVÆÂÓ°¢W‡V7B‡F¶Vâç6VB’çFô&Rƒ“°¢W‡V7B‡F¶VâçFö¶Vâ’ææ÷BçFô&R†æçFö¶Vâ“°¢W‡V7B‡F¶VâæFV6´–æFW‚’çFô&TçVÆÂ‚“°¢Ò“° ¢—B‚vW‡—&W2âö67W–VBÆö&'’B3–FÆRÖ–çWFW2FW7—FR&VG2Â†V'F&VG2æB6fVB×Fö¶Vâ6Æ–×2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’26VFVC°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢B„Äô$%•ô”DÄUôÕ2Ò“°¢v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VBçFö¶VâÒ“°¢v—BÒç&ööÒçvV%6ö6¶WDÖW76vR‡w22æWfW"Âw–ærr“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢B„Äô$%•ô”DÄUôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B‡w2æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w&ööÒW‡—&VBrÒ“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—B‚w&VæWw27F—f—G’öâVffV7F—fRÆö&'’6†ævW2æBæWr‡VÖâö67Wæ7’Âæ÷B&V¦V7FVB÷"–FVçF–6Â6Æ–×2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’26VFVC°¢v—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢Bƒ“°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VBçFö¶VâÂÆ“¢ww&öærrÒ’’ç7FGW2’çFô&RƒC“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VBçFö¶VâÂæ–6¶æÖS¢tærÂÆ“¢wF&ÆRrÂf—'7EÆ–W#¢vC#rÂFV6´–æFWƒ¢Ò“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²“°¢Bƒ#“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VBçFö¶VâÂæ–6¶æÖS¢rærÂÆ“¢wF&ÆRrÂf—'7EÆ–W#¢vC#rÂFV6´–æFWƒ¢Ò“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²#“°¢Ò“° ¢—B‚w7F'G2F†RV×G’ÖvÖRv–æF÷röâ7F'C²öÆBÆö&'’6ö6¶WG2æB&÷G2Fòæ÷B¶VWF†RvÖR&W6VçBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’26VFVC°¢v—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢Bƒ“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÒ“°¢W‡V7B†ÖWFöb†Ò’’çFôÖF6„ö&¦V7B‡²†6S¢wÆ––ærrÂV×G•6–æ6S¢÷&–v–â²ÂÆ7D7F—fTC¢÷&–v–â²Ò“°¢Bƒ²tÔUôTÕE•ôÕ2Ò“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFæ†2‚vÖWFr’’çFô&R‡G'VR“°¢Bƒ²tÔUôTÕE•ôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—B‚v6æ6VÇ2vÖR'6Væ6Röâ&V6öææV7C²F—7Æ6–ær6ö6¶WB6ææ÷B6Æö&&W"F†RæWr&W6Væ6R÷"&VæWr7F—f—G’rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bf—'7BÒv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÆVfR†ÒÂf—'7B“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&R†÷&–v–â²“°¢B„tÔUôTÕE•ôÕ2“°¢6öç7B&6²Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢W‡V7B†ÖWFöb†Ò’’çFôÖF6„ö&¦V7B‡²V×G•6–æ6S¢çVÆÂÂÆ7D7F—fTC¢÷&–v–âÒ“°¢B„tÔUôTÕE•ôÕ2²“°¢6öç7B&WÆ6VÖVçBÒv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢v—BÆVfR†ÒÂ&6²“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&TçVÆÂ‚“°¢v—BÆVfR†ÒÂ&WÆ6VÖVçB“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&R†÷&–v–â²tÔUôTÕE•ôÕ2²“°¢Ò“° ¢—B‚v¶VW2vÖR–æ7F—f—G’B6—‚†÷W'2Â–æ6ÇVF–ærgFW"†–&W&æF–öâÂæB&V¦V7G2ÆFR7F–öâ&Vf÷&R×WFF–öârÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢B…$ôôÕõEDÅôÕ2Ò“°¢6öç7BÒÒv—Bv¶R†VçbÂ&ööÔ–B“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²$ôôÕõEDÅôÕ2“°¢B…$ôôÕõEDÅôÕ2“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢W‡V7B‡w2æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w&ööÒW‡—&VBrÒ“°¢v—BÆVfR†ÒÂw2“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—B‚vFöW2æ÷B&VæWr7F—f—G’öâW'&÷'2ÂF¶V÷fW"÷"GWÆ–6FRöÆ–7“²66WFVBFV6—6–öç2æB6öç6VçB6†ævW2Fò&VæWr—BrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ2“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢v—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÒç&ööÒçvV%6ö6¶WDÖW76vR‡w22æWfW"Âw²r“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢v—BÖW76vR†ÒÂw2Â²G—S¢vFV6–FRrÂ6VC¢ÂFV6—6–öä–C¢ÓÂ6†ö–6S¢²¶–æC¢w72rÒÒ“°¢v—BÖW76vR†ÒÂw2Â²G—S¢w&W7F'E&W7öæBrÂ–C¢ÓÂ66WC¢G'VRÒ“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢"ÂF¶V÷fW#¢G'VRÒ“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v÷F–öç2rÂöÆ–7“¢²gVÆÄ6öçG&öÃ¢G'VRÒÒ“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²“°¢Bƒ#“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v÷F–öç2rÂöÆ–7“¢²gVÆÄ6öçG&öÃ¢G'VRÒÒ“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²“°¢v—BÖW76vR†ÒÂw2Â²G—S¢w&W7F'BrÒ“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²#“°¢Bƒ3“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â²3“°¢Ò“° ¢—B‚w&WF–ç2F†Rf–æ—6†VBÖvÖRFVFÆ–æR7&÷72&VG2Â&V6öææV7BæB†–&W&æF–öâÂF†Vâ6Æ÷6W2B3Ö–çWFW2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢ÆWBÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢ÆWBw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢6öç7BVæBÒ÷&–v–â²°¢W‡V7B†ÖWFöb†Ò’æVæFVDB’çFô&R†VæB“°¢Bƒcó“°¢v—BÆVfR†ÒÂw2“°¢w2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ“°¢ÒÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb†Ò’æVæFVDB’çFô&R†VæB“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†VæB²tÔUôõdU%ôÕ2“°¢Bƒ²tÔUôõdU%ôÕ2Ò“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFæ†2‚vÖWFr’’çFô&R‡G'VR“°¢Bƒ²tÔUôõdU%ôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B‡w2æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w&ööÒW‡—&VBrÒ“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—BæV6‚…²væW‡BrÂw&W7F'BuÒ26öç7B’‚rW26ÆV'2F†RöÆB÷7BÖvÖRFVFÆ–æRæB&Vv–ç2æWr7–6ÆRrÂ7–æ2†÷’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢Bƒ#“°¢–b†÷ÓÓÒvæW‡Br’v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒöæW‡FÂ²6VC¢ÂFö¶Vã¢6VG5³ÒçFö¶VâÒ“°¢VÇ6Rv—BÖW76vR†ÒÂw2Â²G—S¢w&W7F'BrÒ“°¢W‡V7B†ÖWFöb†Ò’’çFôÖF6„ö&¦V7B‡²†6S¢÷ÓÓÒvæW‡BròvÆö&'’r¢wÆ––ærrÂVæFVDC¢çVÆÂÂÆ7D7F—fTC¢÷&–v–â²#Ò“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’ææ÷BçFô&R†÷&–v–â²²tÔUôõdU%ôÕ2“°¢Ò“° ¢—B‚vÖ–w&FW2öÆBV×G’&öö×2öæ6Rv—F†÷WB6†æv–ær7F—f—G’ÂæB&W6W'fW2'6Væ6R7&÷72ÆFW"v¶W2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7BöÆBÒÖWFöb†Ò“°¢FVÆWFRöÆBæÆ–fWF–ÖUfW'6–öã°¢FVÆWFRöÆBæV×G•6–æ6S°¢FVÆWFRöÆBæVæFVDC°¢Bƒcó“°¢6öç7Bf—'7BÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb†f—'7B’’çFôÖF6„ö&¦V7B‡²Æ–fWF–ÖUfW'6–öã¢ÂÆ7D7F—fTC¢÷&–v–âÂV×G•6–æ6S¢÷&–v–â²cóÂVæFVDC¢çVÆÂÒ“°¢Bƒ#ó“°¢6öç7B6V6öæBÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb‡6V6öæB’æV×G•6–æ6R’çFô&R†÷&–v–â²có“°¢W‡V7B†v—B6V6öæBç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²có²Äô$%•ôTÕE•ôÕ2“°¢Ò“° ¢—B‚w&V6÷fW'2F†Rf–æ—6†VBF–ÖRg&öÒÆVv7’6æ6†÷B–ç7FVBöbw&çF–æræ÷F†W"÷7BÖvÖRv–æF÷rrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢6öç7BöÆBÒÖWFöb†Ò“°¢FVÆWFRöÆBæÆ–fWF–ÖUfW'6–öã°¢FVÆWFRöÆBæV×G•6–æ6S°¢FVÆWFRöÆBæVæFVDC°¢Bƒcó“°¢6öç7B&W7F÷&VBÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb‡&W7F÷&VB’’çFôÖF6„ö&¦V7B‡²Æ7D7F—fTC¢÷&–v–â²ÂVæFVDC¢÷&–v–â²ÂV×G•6–æ6S¢çVÆÂÒ“°¢W‡V7B†v—B&W7F÷&VBç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²²tÔUôõdU%ôÕ2“°¢Ò“° ¢—B‚w7F'G2vÖR'6Væ6RöæÇ’gFW"F†Rf–æÂ‡VÖâÆVfW2æB&W6W'fW2—BF‡&÷Vv‚Æ&×2ÂW'&÷'2æB†–&W&æF–öârÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢ÆWBÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÆVfR†ÒÂw3“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&TçVÆÂ‚“°¢Bƒ#“°¢v—BÒç&ööÒçvV%6ö6¶WDW'&÷"‡w32æWfW"ÂæWrW'&÷"‚væWGv÷&²r’“°¢Òç7FFRç6ö6¶WG2ç7Æ–6R†Òç7FFRç6ö6¶WG2æ–æFW„öb‡w3’Â“°¢W‡V7B†ÖWFöb†Ò’’çFôÖF6„ö&¦V7B‡²V×G•6–æ6S¢÷&–v–â²#ÂÆ7D7F—fTC¢÷&–v–âÒ“°¢Bƒ3“°¢òòF†RÆFf÷&ÒÖ’&W÷'B6Æ÷6RgFW"W'&÷#²F†B×W7B&R–FV×÷FVçBà¢v—BÒç&ööÒçvV%6ö6¶WD6Æ÷6R‡w32æWfW"ÂÂrrÂfÇ6R“°¢v—BÒç&ööÒæÆ&Ò‚“°¢ÒÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&R†÷&–v–â²#“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²#²tÔUôTÕE•ôÕ2“°¢Bƒ#²tÔUôTÕE•ôÕ2“°¢W‡V7B‚†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓ÷6VCÓgFö¶VãÒG·6VG5³ÒçFö¶VçÖÂ²†VFW'3¢²Ww&FS¢wvV'6ö6¶WBrÒÒ’’ç7FGW2’çFô&Rƒ“°¢W‡V7B†Æ7E6W'fW"æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w&ööÒW‡—&VBrÒ“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—BæV6‚…²wÆ––ærrÂvÆö&'’uÒ26öç7B’‚vW26VBF†B6öÖW2&6²gFW"F†R&ööÒW‡—&VB—26Æ÷6VB2W‡—&VBÂæ÷B&VgW6VBrÂ7–æ2‡†6R’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7BF&ÆRÒ†6RÓÓÒwÆ––ærròv—B7F'FVEF&ÆR†VçbÂ"’¢çVÆÃ°¢6öç7B7&VFVBÒF&ÆRóò†v—BÆö&'’†Vçb’“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ7&VFVC°¢6öç7B6VBÒF&ÆRòF&ÆRç6VG5³Ò¢v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’26VFVC°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢Bƒ“°¢v—BÆVfR†ÒÂw2“°¢òòWfW'–öæRv2v’v†Vâ—BW‡—&VBÂ6òæò6ö6¶WB†V&BF†R¢Bƒ²Äô$%•ôu$4UôÕ2²tÔUôTÕE•ôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Æ7E6W'fW"ÒçVÆÃ°¢òò&VgW6VBWw&FR&V6†W2'&÷w6W"öæÇ’2bÂv†–6‚F†RF&ÆR&WG&–W0¢6öç7B&6²Òv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓ÷6VCÒG·6VBç6VGÒgFö¶VãÒG·6VBçFö¶VçÖÂ²†VFW'3¢²Ww&FS¢wvV'6ö6¶WBrÒÒ“°¢W‡V7B†&6²ç7FGW2’çFô&Rƒ“°¢W‡V7B†Æ7E6W'fW"æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w&ööÒW‡—&VBrÒ“°¢òòFöÆBæBG&÷VC¢æ÷F†–ær¶WBÂæ÷F†–ær&Wf—fVBÂ…EE7F–ÆÂC@¢W‡V7B†Òç7FFRç6ö6¶WG2’çFô†fTÆVæwF‚ƒ“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&TçVÆÂ‚“°¢W‡V7B‚†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’ç7FGW2’çFô&RƒCB“°¢Ò“° ¢—B‚vgFW"F†RvÖRVæG2ÂâV×G’F&ÆR7F–ÆÂ6Æ÷6W2öâF†R÷7BÖvÖRFVFÆ–æRÂæBVæF–ær&W7F'BFöW2æ÷BW‡FVæB—BrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÖW76vR†ÒÂw3Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢Bƒ#“°¢òòF†RVÆ–Ö–æFVBWF†÷"7F–ÆÂæVVG2F†RÆ—f–ær÷öæVçBw26öç6VçBà¢v—BÖW76vR†ÒÂw3Â²G—S¢w&W7F'BrÒ“°¢W‡V7B††÷7Döb†Ò’ç6æ6†÷B‚“òç&W7F'E&WVW7B’çFô&TFVf–æVB‚“°¢W‡V7B†ÖWFöb†Ò’æVæFVDB’çFô&R†÷&–v–â²“°¢6öç7B&WVW7BÒ†÷7Döb†Ò’ç6æ6†÷B‚’ç&W7F'E&WVW7B°¢v—BÖW76vR†ÒÂw3Â²G—S¢w&W7F'E&W7öæBrÂ–C¢&WVW7Bæ–BÂ66WC¢fÇ6RÒ“°¢Bƒ3“°¢v—BÆVfR†ÒÂw3“°¢v—BÆVfR†ÒÂw3“°¢òòF†R÷7BÖvÖR†Æb†÷W"—26†÷'FW"F†âF†R†÷W"âV×G’vÖRvWG0¢W‡V7B†v—BÒç7FFRç7F÷&vRævWDÆ&Ò‚’’çFô&R†÷&–v–â²²tÔUôõdU%ôÕ2“°¢Bƒ²tÔUôõdU%ôÕ2Ò“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFæ†2‚vÖWFr’’çFô&R‡G'VR“°¢Bƒ²tÔUôõdU%ôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFç6—¦R’çFô&Rƒ“°¢Ò“° ¢—B‚v¶VW2'Vææ–ærvÖRF‡&÷Vv‚S’ÖÖ–çWFR'&V²v—F‚æö&öG’6öææV7FVBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢ÆWBÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÆVfR†ÒÂw3“°¢v—BÆVfR†ÒÂw3“°¢W‡V7B„tÔUôTÕE•ôÕ2’çFô&Rƒc¢có“°¢Bƒ²S’¢có“°¢ÒÒv—Bv¶R†VçbÂ&ööÔ–B“°¢v—BÒç&ööÒæÆ&Ò‚“°¢6öç7B&6²Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢W‡V7B†&6²æ6Æ÷6VB’çFô&TçVÆÂ‚“°¢W‡V7B†ÖWFöb†7W'&VçB†VçbÂ&ööÔ–B’’’çFôÖF6„ö&¦V7B‡²†6S¢wÆ––ærrÂV×G•6–æ6S¢çVÆÂÒ“°¢Ò“° ¢—B‚vw&—FRF†Bf–Ç2F¶W2F†RF&ÆR&6²Fòv†B7F÷&vR†öÆG2ÂæBFVÆÇ2WfW'’6VBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢6öç7Bw3Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢6öç7B6fVBÒ7G'V7GW&VD6ÆöæR†Òç7FFRæFFævWB‚v†÷7Br’“°¢òòF†R6æ6†÷Bw&Wr7Bv†BöæRfÇVRÖ’†öÆC²6ÖÆÂw&—FW27F–ÆÂvòF‡&÷Vv€¢6öç7BWBÒÒç7FFRç7F÷&vRçWC°¢Òç7FFRç7F÷&vRçWBÒ7–æ2†¶W’ÂfÇVR’Óâ°¢–b‡G—Vöb¶W’ÓÒw7G&–ærrbbv†÷7Br–â¶W’’F‡&÷ræWrW'&÷"‚u5Ä•DUõDôô$”rr“°¢&WGW&âWB†¶W’ÂfÇVR“°¢Ó°¢Bƒ“°¢v—BW‡V7B†ÖW76vR†ÒÂw3Â²G—S¢v6öæ6VFRrÂ6VC¢Ò’’ç&V¦V7G2çFõF‡&÷r‚u5Ä•DUõDôô$”rr“°¢W‡V7B‡w3æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w6fRf–ÆVBrÒ“°¢W‡V7B‡w3æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w6fRf–ÆVBrÒ“°¢òòæ÷BÆ––æröâg&öÒÖVÖ÷'“¢F†RF&ÆR—2F†R7F÷&VBöæRv–à¢W‡V7B†Òç7FFRæFFævWB‚v†÷7Br’’çFôWVÂ‡6fVB“°¢W‡V7B††÷7Döb†Ò’ævWE7FFR‚’æ÷fW"’çFô&TfÇ7’‚“°¢Òç7FFRç6ö6¶WG2ç7Æ–6Rƒ“°¢Òç7FFRç7F÷&vRçWBÒWC°¢6öç7B&6²Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢W‡V7B†&6²æ6Æ÷6VB’çFô&TçVÆÂ‚“°¢W‡V7B††÷7Döb†7W'&VçB†VçbÂ&ööÔ–B’’ævWE7FFR‚’æ÷fW"’çFô&TfÇ7’‚“°¢Ò“° ¢—B‚v&ööÒv†÷6R6æ6†÷BFöW2æ÷BÆöB—2¶WBf÷"f—‚æBç7vW'2Væf–Æ&ÆRÖVçv†–ÆRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BvööBÒ7G'V7GW&VD6ÆöæR†7W'&VçB†VçbÂ&ööÔ–B’ç7FFRæFFævWB‚v†÷7Br’’2&V6÷&CÇ7G&–ærÂVæ¶æ÷vãã°¢6öç7B'&ö¶VâÒ²ââævööBÂ7FFS¢çVÆÂÓ°¢7W'&VçB†VçbÂ&ööÔ–B’ç7FFRæFFç6WB‚v†÷7BrÂ'&ö¶Vâ“°¢Bƒ“°¢6öç7BÒÒv—Bv¶R†VçbÂ&ööÔ–B“°¢Æ7E6W'fW"ÒçVÆÃ°¢6öç7Bw2Òv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓ÷6VCÓgFö¶VãÒG·6VG5³ÒçFö¶VçÖÂ²†VFW'3¢²Ww&FS¢wvV'6ö6¶WBrÒÒ“°¢W‡V7B‡w2ç7FGW2’çFô&Rƒ“°¢W‡V7B†Æ7E6W'fW"æ6Æ÷6VB’çFôWVÂ‡²6öFS¢Â&V6öã¢w&ööÒVæf–Æ&ÆRrÒ“°¢W‡V7B‚†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’ç7FGW2’çFô&RƒS2“°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢6VG5³ÒçFö¶VâÒ’’ç7FGW2’çFô&RƒS2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†Òç7FFRæFFævWB‚v†÷7Br’’çFôWVÂ†'&ö¶Vâ“°¢òòFWÆ÷’F†B6â&VB—Bv–âf–æG2F†RF&ÆRv†W&R—Bv0¢Òç7FFRæFFç6WB‚v†÷7BrÂvööB“°¢Bƒ#“°¢v—Bv¶R†VçbÂ&ööÔ–B“°¢6öç7B&6²Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢W‡V7B†&6²æ6Æ÷6VB’çFô&TçVÆÂ‚“°¢òòæBv†–ÆR—B6ææ÷BÂæ÷BWfVâFVFÆ–æRÆöær7BFVÆWFW2—@¢7W'&VçB†VçbÂ&ööÔ–B’ç7FFRæFFç6WB‚v†÷7BrÂ'&ö¶Vâ“°¢B…$ôôÕõEDÅôÕ2¢"“°¢6öç7BÆFRÒv—Bv¶R†VçbÂ&ööÔ–B“°¢v—BÆFRç&ööÒæÆ&Ò‚“°¢W‡V7B†ÆFRç7FFRæFFævWB‚v†÷7Br’’çFôWVÂ†'&ö¶Vâ“°¢W‡V7B†ÆFRç7FFRæFFæ†2‚vÖWFr’’çFô&R‡G'VR“°¢Ò“° ¢—B‚v†æFÆW2Æö&'’6ö6¶WBW'&÷'2v—F‚F†R6ÖRw&6RÂæBFöW2æ÷BW‡FVæB—BöâGWÆ–6FR6Æ÷6RrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂÒÒÒv—BÆö&'’†Vçb“°¢6öç7B6VBÒv—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’26VFVC°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VB“°¢Bƒ“°¢v—BÒç&ööÒçvV%6ö6¶WDW'&÷"‡w22æWfW"ÂæWrW'&÷"‚væWGv÷&²r’“°¢Òç7FFRç6ö6¶WG2ç7Æ–6R†Òç7FFRç6ö6¶WG2æ–æFW„öb‡w2’Â“°¢Bƒ#“°¢v—BÒç&ööÒçvV%6ö6¶WD6Æ÷6R‡w22æWfW"ÂÂrrÂfÇ6R“°¢W‡V7B†ÖWFöb†Ò’æÆö&'”w&6Sòå²suÒ’çFô&R†÷&–v–â²²Äô$%•ôu$4UôÕ2“°¢W‡V7B†ÖWFöb†Ò’æÆ7D7F—fTB’çFô&R†÷&–v–â“°¢Bƒ²Äô$%•ôu$4UôÕ2“°¢v—BÒç&ööÒæÆ&Ò‚“°¢W‡V7B†ÖWFöb†Ò’æV×G•6–æ6R’çFô&R†÷&–v–â²²Äô$%•ôu$4UôÕ2“°¢Ò“° ¢—B‚w7WÆ–W2âVæ¶æ÷vâÆVv7’f–æ—6†VBF–ÖRöæÇ’öæ6Rv—F†÷WB6†æv–ær7F—f—G’÷"6öææV7FVB&W6Væ6RrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7BÒÒ7W'&VçB†VçbÂ&ööÔ–B“°¢6öç7Bw2Òv—B÷Vâ†VçbÂ&ööÔ–BÂ6VG5³Ò“°¢Bƒ“°¢v—BÖW76vR†ÒÂw2Â²G—S¢v6öæ6VFRrÂ6VC¢Ò“°¢6öç7BöÆBÒÖWFöb†Ò“°¢FVÆWFRöÆBæÆ–fWF–ÖUfW'6–öã°¢FVÆWFRöÆBæV×G•6–æ6S°¢FVÆWFRöÆBæVæFVDC°¢6öç7B6æÒÒç7FFRæFFævWB‚v†÷7Br’2&WGW&åG—SÄ†÷7E²w6æ6†÷BuÓã°¢FVÆWFR6æçF–Ö–æs°¢Bƒcó“°¢6öç7Bf—'7BÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb†f—'7B’’çFôÖF6„ö&¦V7B‡²V×G•6–æ6S¢çVÆÂÂVæFVDC¢÷&–v–â²cóÂÆ7D7F—fTC¢÷&–v–â²Ò“°¢Bƒ#ó“°¢6öç7B6V6öæBÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B†ÖWFöb‡6V6öæB’æVæFVDB’çFô&R†÷&–v–â²có“°¢Ò“°§Ò“° ¦FW67&–&R‚w&W7F'B6öç6VçB7&÷72†–&W&æF–öârÂ‚’Óâ°¢—B‚wv—G2f÷"6öææV7FVBÆ–W'2ÂF†Vâ&W7F'G2v†VâF†RÆ7BVæF–ærf÷FW"F—66öææV7G2gFW"v¶RrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÒÒv—B7F'FVEF&ÆR†VçbÂ2“°¢6öç7B·w3Âw3Âw3%ÒÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³ÂÂ%Ò“°¢6öç7Bf—'7BÒv—Bv¶R†VçbÂ&ööÔ–B“°¢6öç7B6VVBÒ†÷7Döb†f—'7B’ævWE7FFR‚’ç6VVC°¢v—Bf—'7Bç&ööÒçvV%6ö6¶WDÖW76vR‡w32æWfW"Â¥4ôâç7G&–æv–g’‡²G—S¢w&W7F'BrÒ’“°¢6öç7B&WÒ6VçDöb‡w3’æf–æB‚†Ò’ÓâÒçG—RÓÓÒw&W7F'EVæF–ærr’°¢W‡V7B‡&W’çFôÖF6„ö&¦V7B‡²'“¢Âv—F–æs¢³Â%ÒÒ“°¢W‡V7B††÷7Döb†f—'7B’ævWE7FFR‚’ç6VVB’çFô&R‡6VVB“°¢v—Bf—'7Bç&ööÒçvV%6ö6¶WDÖW76vR‡w32æWfW"Â¥4ôâç7G&–æv–g’‡²G—S¢w&W7F'E&W7öæBrÂ–C¢&Wæ–BÂ66WC¢G'VRÒ’“°¢W‡V7B††÷7Döb†f—'7B’ævWE7FFR‚’ç6VVB’çFô&R‡6VVB“° ¢6öç7Bvö¶VâÒv—Bv¶R†VçbÂ&ööÔ–B“°¢v—Bvö¶Vâç&ööÒçvV%6ö6¶WD6Æ÷6R‡w3"2æWfW"ÂÂvvöæRrÂG'VR“°¢W‡V7B‡6VçDöb‡w3’æf–ÇFW"‚†Ò’ÓâÒçG—RÓÓÒw&W7F'FVBr’’çFôWVÂ…·²G—S¢w&W7F'FVBrÂ'“¢ÕÒ“°¢6öç7BæW‡E6VVBÒ†÷7Döb‡vö¶Vâ’ævWE7FFR‚’ç6VVC°¢W‡V7B†æW‡E6VVB’ææ÷BçFô&R‡6VVB“°¢W‡V7B‡vö¶Vâç7FFRæFFævWB‚vÖWFr’’çFôÖF6„ö&¦V7B‡²6VVC¢æW‡E6VVBÒ“°¢W‡V7B‡vö¶Vâç7FFRæFFævWB‚v†÷7Br’’ææ÷BçFô†fU&÷W'G’‚w&W7F'E&WVW7Br“°¢Ò“°§Ò“° ¦FW67&–&R‚wF†RFVÂæBF†R&ööÒ6VVBrÂ‚’Óâ°¢6öç7BÖWFöbÒ†Ó¢ÖVÖ÷'•&ööÒ’ÓâÒç7FFRæFFævWB‚vÖWFr’2&ööÔÖWF°¢ò¢¢WfW'’6VBw2†æBæBÆ–'&'’Â–â÷&FW"Â26&B–G2â¢ğ¢6öç7BFVÂÒ‡3¢vÖU7FFR’Óâ¥4ôâç7G&–æv–g’‡2ç¦öæW2æÖ‚‡¢’Óâ²ââç¢æ†æBÂââç¢æÆ–'&'•ÒæÖ‚†–B’Óâ2æö&¦V7G5¶–EÒæ6&D–B’’“°¢ò¢¢F†RFVÂ6VBF†B6V&6†VB÷WBF†R3"Ö&—B&ööÒ6VVBv÷VÆB&V'V–ÆBöffÆ–æRâ¢ğ¢6öç7Bg&öÕ6VVBÒ†ÖWF¢&ööÔÖWF’Óà¢7&VFTvÖR‡&ööÔ6öæf–r†ÖWFç6VVBÂÖWFçÆ–W$6÷VçBÂÖWFæ&÷E6VG2ÂÖWFæFV6µ–6·2ÂÖWFæ7W7FöÔFV6·2ÂÖWFæf—'7EÆ–W"ÂÖWFçÆ’ÂÖWFææÖW2’’ç7FFS° ¢—B‚væV—F†W"7F'FVBvÖRæ÷"&W7F'FVBöæR6â&RFVÇBv–âg&öÒF†R&ööÒ6VVBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7B·w3Âw3ÒÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³ÂÒ“°¢6öç7BÒÒv—Bv¶R†VçbÂ&ööÔ–B“°¢W‡V7B††÷7Döb†Ò’ævWE7FFR‚’ç6VVB’çFô&R†ÖWFöb†Ò’ç6VVB“°¢W‡V7B†FVÂ††÷7Döb†Ò’ævWE7FFR‚’’’ææ÷BçFô&R†FVÂ†g&öÕ6VVB†ÖWFöb†Ò’’’“° ¢v—BÒç&ööÒçvV%6ö6¶WDÖW76vR‡w32æWfW"Â¥4ôâç7G&–æv–g’‡²G—S¢w&W7F'BrÒ’“°¢6öç7B&WÒ6VçDöb‡w3’æf–æB‚‡‚’Óâ‚çG—RÓÓÒw&W7F'EVæF–ærr’°¢v—BÒç&ööÒçvV%6ö6¶WDÖW76vR‡w32æWfW"Â¥4ôâç7G&–æv–g’‡²G—S¢w&W7F'E&W7öæBrÂ–C¢&Wæ–BÂ66WC¢G'VRÒ’“°¢W‡V7B‡6VçDöb‡w3’ç6öÖR‚‡‚’Óâ‚çG—RÓÓÒw&W7F'FVBr’’çFô&R‡G'VR“°¢W‡V7B††÷7Döb†Ò’ævWE7FFR‚’ç6VVB’çFô&R†ÖWFöb†Ò’ç6VVB“°¢W‡V7B†FVÂ††÷7Döb†Ò’ævWE7FFR‚’’’ææ÷BçFô&R†FVÂ†g&öÕ6VVB†ÖWFöb†Ò’’’“°¢Ò“°§Ò“° ¦FW67&–&R‚w&Wv–æB7&÷72†–&W&æF–öârÂ‚’Óâ°¢—B‚v&WVW7BF†RF&ÆR†2æ÷Bç7vW&VB–WB—27F–ÆÂ66WFVBgFW"F†Rö&¦V7Bv¶W2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7B·w3Âw3ÒÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³ÂÒ“°¢ÆWBvö¶VâÒv—Bv¶R†VçbÂ&ööÔ–B“°¢6öç7B6VæBÒ‡w3¢f¶U6ö6¶WBÂÓ¢Væ¶æ÷vâ’Óâvö¶Vâç&ööÒçvV%6ö6¶WDÖW76vR‡w22æWfW"Â¥4ôâç7G&–æv–g’†Ò’“°¢6öç7B7FFRÒ‚“¢vÖU7FFRÓâ†÷7Döb‡vö¶Vâ’ævWE7FFR‚’° ¢òòF†RC#æBF†R×VÆÆ–vç2ÂV6‚6VBç7vW&–ær—G2÷vâ&WVW7@¢f÷"†ÆWBwV&BÒ²7FFR‚’çGW&âæçVÖ&W"ÓÓÒ²wV&B²²’°¢W‡V7B†wV&B’çFô&TÆW75F†âƒ#“°¢f÷"†6öç7B·6VBÂw5Òöb·w3Âw3ÒæVçG&–W2‚’’°¢6öç7B&WÒ&ö¦V7B‡7FFR‚’Â6VB26VB’çVæF–æs°¢–b‚&WÇÂ&Wç6VBÓÒ6VB’6öçF–çVS°¢6öç7B6†ö–6RÒ&Wæ¶–æBÓÓÒv×VÆÆ–vârò²¶–æC¢v×VÆÆ–vârÂ¶VW¢G'VRÒ¢²¶–æC¢&Wæ¶–æBÓ°¢v—B6VæB‡w2Â²G—S¢vFV6–FRrÂ6VBÂFV6—6–öä–C¢&Wæ–BÂ6†ö–6RÒ“°¢Ğ¢Ğ¢6öç7BÆ–fRÒ7FFR‚’çÆ–W'5³ÒæÆ–fS°¢v—B6VæB‡w3Â²G—S¢vÖçVÂæG&rrÂ6VC¢ÂÆ–W#¢Â6÷VçC¢Ò“°¢6öç7Bæ6†÷'2Ò6VçDöb‡w3’æf–ÇFW"‚†Ò’ÓâÒææ6†÷'2’æB‚Ó’ææ6†÷'2°¢6öç7BFòÒ²ââææ6†÷'5Òç&WfW'6R‚’æf–æB‚†’Óâç6VBÓÓÒ’ç6W°¢v—B6VæB‡w3Â²G—S¢vÖçVÂæF§W7DÆ–fRrÂ6VC¢ÂÆ–W#¢ÂFVÇF¢ÓRÒ“°¢v—B6VæB‡w3Â²G—S¢w&Wv–æE&WVW7BrÂFòÒ“°¢6öç7BVæF–ærÒ6VçDöb‡w3’æf–ÇFW"‚†Ò’ÓâÒçG—RÓÓÒw&Wv–æEVæF–ærr’æB‚Ó’° ¢vö¶VâÒv—Bv¶R†VçbÂ&ööÔ–B“°¢v—B6VæB‡w3Â²G—S¢w&Wv–æE&W7öæBrÂ–C¢VæF–æræ–BÂ66WC¢G'VRÒ“° ¢W‡V7B‡6VçDöb‡w3’æf–ÇFW"‚†Ò’ÓâÒçG—RÓÓÒw&Wv–æE&W6öÇfVBr’æB‚Ó’’çFôÖF6„ö&¦V7B‡²–C¢VæF–æræ–BÂ÷WF6öÖS¢v66WFVBrÒ“°¢W‡V7B‡6VçDöb‡w3’æB‚Ó“òçG—R’ææ÷BçFô&R‚vW'&÷"r“°¢W‡V7B‡7FFR‚’çÆ–W'5³ÒæÆ–fR’çFô&R†Æ–fR“°¢Ò“°§Ò“° ¦FW67&–&R‚vÆVâ7FW2‡v—&SÖFVÇF’rÂ‚’Óâ°¢G—R7FW4×6rÒ²G—S¢w7FW2s²FVg4FVÇFó¢G'VS²f–Wt—4Æ7E7FWó¢G'VS²f–Wsó¢²FVg3¢&V6÷&CÇ7G&–ærÂVæ¶æ÷vãâÓ²7FW3¢²f–Wsó¢²FVg3¢&V6÷&CÇ7G&–ærÂVæ¶æ÷vãâÒÕµÒÓ°¢6öç7B7FW4öbÒ‡w3¢f¶U6ö6¶WB’Óâw2ç6VçBæf–ÇFW"‚†Ò“¢Ò—27FW4×6rÓâ†Ò2²G—Só¢7G&–ærÒ’çG—RÓÓÒw7FW2r“°¢6öç7BFVg4–âÒ†Ó¢7FW4×6r’Óâ²ââæÒç7FW2æfÆDÖ‚‡2’Óâö&¦V7Bæ¶W—2‡2çf–WsòæFVg2óò·Ò’’Âââäö&¦V7Bæ¶W—2†Òçf–WsòæFVg2óò·Ò•Ó°¢&Vf÷&TV6‚‚‚’Óâ°¢òòöæÇ’F†RWw&FRVçfVÆ÷R—2f¶VBÂ2–âF†R&ööÒÆ–fV7–6ÆRFW7G0¢6öç7BæF—fU&W7öç6RÒ&W7öç6S°¢f’ç7GV$vÆö&Â‚u&W7öç6RrÂ6Æ72W‡FVæG2æF—fU&W7öç6R°¢6öç7G'V7F÷"†&öG“ó¢&öG”–æ—BÂçVÆÂÂ–æ—Có¢&W7öç6T–æ—B’°¢7WW"†&öG’Â–æ—Còç7FGW2ÓÓÒò²ââæ–æ—BÂ7FGW3¢#Ò¢–æ—B“°¢–b†–æ—Còç7FGW2ÓÓÒ’ö&¦V7BæFVf–æU&÷W'G’‡F†—2Âw7FGW2rÂ²fÇVS¢Ò“°¢Ğ¢Ò“°¢f’ç7GV$vÆö&Â‚uvV%6ö6¶WE—"rÂ6Æ72°¢ÒæWrf¶U6ö6¶WB‚“°¢ÒæWrf¶U6ö6¶WB‚“°¢Ò“°¢Ò“°¢gFW$V6‚‚‚’Óâf’çVç7GV$ÆÄvÆö&Ç2‚’“° ¢—B‚v6ö6¶WBF†B6·2f÷"—B¶VW2F†RfÆrF‡&÷Vv‚†–&W&æF–öâÂæBvWG2æòFVf–æ—F–öâöbF†R&ö&B—B6†÷w2rÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂ6VG2ÒÒv—B7F'FVEF&ÆR†VçbÂ"“°¢6öç7B&W2Òv—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓ÷6VCÓgFö¶VãÒG·6VG5³ÒçFö¶VçÒgv—&SÖFVÇFÂ²†VFW'3¢²Ww&FS¢wvV'6ö6¶WBrÒÒ“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ“°¢6öç7Bw3Ò&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’ç7FFRç6ö6¶WG2æB‚Ó’°¢W‡V7B‡w3æFW6W&–Æ—¦TGF6†ÖVçB‚’’çFôWVÂ‡²¶–æC¢vvÖRrÂ6VC¢ÂFVÇF¢G'VRÒ“°¢6öç7B·w3ÒÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³Ò“°¢ÆWBvö¶VâÒv—Bv¶R†VçbÂ&ööÔ–B“°¢6öç7B6VæBÒ‡w3¢f¶U6ö6¶WBÂÓ¢Væ¶æ÷vâ’Óâvö¶Vâç&ööÒçvV%6ö6¶WDÖW76vR‡w22æWfW"Â¥4ôâç7G&–æv–g’†Ò’“°¢6öç7B7FFRÒ‚“¢vÖU7FFRÓâ†÷7Döb‡vö¶Vâ’ævWE7FFR‚’°¢f÷"†ÆWBwV&BÒ²7FFR‚’çGW&âæçVÖ&W"ÓÓÒ²wV&B²²’°¢W‡V7B†wV&B’çFô&TÆW75F†âƒ#“°¢f÷"†6öç7B·6VBÂw5Òöb·w3Âw3ÒæVçG&–W2‚’’°¢6öç7B&WÒ&ö¦V7B‡7FFR‚’Â6VB26VB’çVæF–æs°¢–b‚&WÇÂ&Wç6VBÓÒ6VB’6öçF–çVS°¢6öç7B6†ö–6RÒ&Wæ¶–æBÓÓÒv×VÆÆ–vârò²¶–æC¢v×VÆÆ–vârÂ¶VW¢G'VRÒ¢²¶–æC¢&Wæ¶–æBÓ°¢v—B6VæB‡w2Â²G—S¢vFV6–FRrÂ6VBÂFV6—6–öä–C¢&Wæ–BÂ6†ö–6RÒ“°¢Ğ¢Ğ ¢òòF†Rö&¦V7B†–&W&æFW2&WGvVVâGvòvW7GW&W3¢F†R6ö6¶WG27F’ÂF†RVæ6öFW'2vğ¢vö¶VâÒv—Bv¶R†VçbÂ&ööÔ–B“°¢6öç7B6†÷vâÒö&¦V7Bæ¶W—2‡&ö¦V7B‡7FFR‚’Â’æFVg2“°¢W‡V7B‡6†÷vâæÆVæwF‚’çFô&Tw&VFW%F†âƒ“°¢w3ç6VçBÒµÓ°¢w3ç6VçBÒµÓ°¢v—B6VæB‡w3Â²G—S¢vÖçVÂæF§W7DÆ–fRrÂ6VC¢ÂÆ–W#¢ÂFVÇF¢ÓÒ“° ¢6öç7BÆVâÒ7FW4öb‡w3’æB‚Ó’°¢W‡V7B†ÆVâæFVg4FVÇF’çFô&R‡G'VR“°¢W‡V7B†FVg4–â†ÆVâ’æf–ÇFW"‚†–B’Óâ6†÷vâæ–æ6ÇVFW2†–B’’’çFôWVÂ…µÒ“°¢òòF"g&öÒ&Vf÷&RF†—2'V–ÆB6¶VBf÷"æ÷F†–æræB7F–ÆÂvWG2WfW'’f–Wrv†öÆP¢6öç7BgVÆÂÒ7FW4öb‡w3’æB‚Ó’°¢W‡V7B†gVÆÂæFVg4FVÇF’çFô&UVæFVf–æVB‚“°¢W‡V7B„ö&¦V7Bæ¶W—2†gVÆÂçf–WræFVg2’æÆVæwF‚’çFô&Tw&VFW%F†âƒ“°¢Ò“°§Ò“° ¦FW67&–&R‚r%&öçFò"–âF†Rv—F–ær&ööÒrÂ‚’Óâ°¢G—RÆö&'’Ò²†6S¢7G&–æs²&VG“¢&V6÷&CÇ7G&–ærÂG'VSã²&÷D6÷VçC¢çVÖ&W"ÂçVÆÃ²6VDÖ¢&V6÷&CÇ7G&–ærÂçVÖ&W#âÂçVÆÂÓ°¢6öç7BÆö&'”öbÒ7–æ2†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂÆö&'•Fö¶Vã¢7G&–ær’Óâ†v—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’’2Æö&'“°¢6öç7B6Æ–ÒÒ†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂ&öG“¢&V6÷&CÇ7G&–ærÂVæ¶æ÷vãâ’Óâ&u÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ&öG’“°¢6öç7B÷VâÒ7–æ2†Vçc¢VçbÂÆ“ó¢7G&–ær’Óà¢†v—B†v—B&u÷7B†VçbÂr÷&öö×2rÂÆ’ò²Æ’Ò¢·Ò’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ° ¢—B‚w7F'G2öâF†RÆ7B%&öçFò"Âæ÷B&Vf÷&S²F†RÆ7B6Æ–Òç7vW'2v—F‚—G2vÖR6VBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B÷Vâ†VçbÂwF&ÆRr“°¢6öç7BæÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢6öç7B¦VâÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂ6VC¢2ÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂ&VG“¢G'VRÒ“°¢W‡V7B†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’çFôÖF6„ö&¦V7B‡²†6S¢vÆö&'’rÂ&VG“¢²ss¢G'VRÒÒ“°¢òòâöÆFW"6Æ–VçB7F–ÆÂ&W76–ær$6öÖ\:v""v—G2f÷"¦VâFöğ¢6öç7BV&Ç’Òv—B&u÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÒ“°¢W‡V7B†V&Ç’ç7FGW2’çFô&RƒC’“°¢W‡V7B†v—BV&Ç’æ§6öâ‚’’çFôWVÂ‡²W'&÷#¢væVVB×&VG’rÒ“° ¢6öç7BÆ7BÒv—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂ&VG“¢G'VRÒ“°¢W‡V7B†Æ7Bç7FGW2’çFô&Rƒ#“°¢W‡V7B†v—BÆ7Bæ§6öâ‚’’çFôÖF6„ö&¦V7B‡²6VC¢ÂFö¶Vã¢¦VâçFö¶VâÂ†6S¢wÆ––ærrÒ“°¢W‡V7B†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’çFôÖF6„ö&¦V7B‡²†6S¢wÆ––ærrÂ&VG“¢·ÒÂ6VDÖ¢²ss¢Âs2s¢ÒÒ“°¢Ò“° ¢—B‚v6VBv—F†÷WBFV6²6ææ÷B6’—BÂæBF¶–ær—B&6²7F÷2F†R7F'BrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B÷Vâ†VçbÂwF&ÆRr“°¢6öç7BæÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’’26VFVC°¢6öç7B¦VâÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂ&VG“¢G'VRÒ“°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ç&VG’’çFôWVÂ‡·Ò“°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂFV6´–æFWƒ¢Â&VG“¢G'VRÒ“°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂ&VG“¢fÇ6RÒ“°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂ&VG“¢G'VRÒ“°¢W‡V7B†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’çFôÖF6„ö&¦V7B‡²†6S¢vÆö&'’rÂ&VG“¢²µ7G&–ær†¦Vâç6VB•Ó¢G'VRÒÒ“°¢Ò“° ¢—B‚væWr'VÆW26²WfW'–öæRv–ã²æWrFV6²6·2öæÇ’—G2÷vâ6VBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B÷Vâ†VçbÂwF&ÆRr“°¢6öç7BæÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Â&VG“¢G'VRÒ’’æ§6öâ‚’’26VFVC°¢6öç7B¦VâÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÒ’’æ§6öâ‚’’26VFVC°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂFV6´–æFWƒ¢Ò“°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ç&VG’’çFôWVÂ‡²µ7G&–ær†æç6VB•Ó¢G'VRÒ“°¢òòæ–6¶æÖR—2æ÷B'VÆP¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂæ–6¶æÖS¢t¦VârÒ“°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ç&VG’’çFôWVÂ‡²µ7G&–ær†æç6VB•Ó¢G'VRÒ“°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÂf—'7EÆ–W#¢vC#rÒ“°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ç&VG’’çFôWVÂ‡·Ò“° ¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂ&VG“¢G'VRÒ“°¢v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂFV6´–æFWƒ¢"Ò“°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ç&VG’’çFôWVÂ‡·Ò“°¢Ò“° ¢—B‚'F†R&÷B6÷VçB—2F†R&ööÒw3¢öæRW'6öâæB&÷B7F'BöâF†BöæRu&öçFòr"Â7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B÷Vâ†Vçb“°¢W‡V7B‚†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂ&÷D6÷VçC¢’Ò’’ç7FGW2’çFô&RƒC“°¢6öç7BæÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Â&÷D6÷VçC¢Ò’’æ§6öâ‚’’26VFVC°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’æ&÷D6÷VçB’çFô&Rƒ“°¢6öç7B&W2Òv—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂ&VG“¢G'VRÒ“°¢W‡V7B†v—B&W2æ§6öâ‚’’çFôÖF6„ö&¦V7B‡²†6S¢wÆ––ærrÒ“°¢W‡V7B††÷7Döb‡&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’’ævWE7FFR‚’çÆ–W'2’çFô†fTÆVæwF‚ƒ"“°¢Ò“° ¢—B‚vöæRW'6öâB†æB×Æ–VBF&ÆR7F—2&VG’æBv—G2f÷"6V6öæBrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒv—B÷Vâ†VçbÂwF&ÆRr“°¢6öç7BæÒ†v—B†v—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢6öç7B&W2Òv—B6Æ–Ò†VçbÂ&ööÔ–BÂ²Æö&'•Fö¶VâÂFö¶Vã¢æçFö¶VâÂ&VG“¢G'VRÒ“°¢W‡V7B†v—B&W2æ§6öâ‚’’çFôÖF6„ö&¦V7B‡²†6S¢vÆö&'’rÒ“°¢W‡V7B†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’çFôÖF6„ö&¦V7B‡²†6S¢vÆö&'’rÂ&VG“¢²µ7G&–ær†æç6VB•Ó¢G'VRÒÒ“°¢Ò“°§Ò“° ¦FW67&–&R‚væ–6¶æÖW2æBF†R6†&VB'VÆW2rÂ‚’Óâ°¢G—RÆö&'’Ò²æÖW3¢&V6÷&CÇ7G&–ærÂ7G&–æsã²Æ“¢7G&–æs²f—'7EÆ–W#¢7G&–ærÂçVÆÃ²vÖS¢²6VC¢çVÖ&W#²æÖS¢7G&–ærÕµÒÂçVÆÂÓ°¢6öç7BÆö&'”öbÒ7–æ2†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂÆö&'•Fö¶Vã¢7G&–ær’Óâ†v—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’’2Æö&'“° ¢—B‚wF†R7&VF÷"÷Vç2F†R&ööÒv—F‚—G2'VÆW2ÂæBç’6VFVB6Æ–Ò6†ævW2F†VÒf÷"WfW'–öæRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ²Æ“¢wF&ÆRrÂf—'7EÆ–W#¢vC#rÂ6VVC¢rÒ’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢W‡V7B†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’çFôÖF6„ö&¦V7B‡²Æ“¢wF&ÆRrÂf—'7EÆ–W#¢vC#rÒ“° ¢6öç7BÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFV6´–æFWƒ¢Ò’’æ§6öâ‚’’26VFVC°¢6öç7B&VgW6VBÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢çFö¶VâÂÆ“¢v6†÷2rÒ“°¢W‡V7B‡&VgW6VBç7FGW2’çFô&RƒC“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢çFö¶VâÂÆ“¢w67&—FVBrÂf—'7EÆ–W#¢w&æFöÒrÒ“°¢W‡V7B†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’çFôÖF6„ö&¦V7B‡²Æ“¢w67&—FVBrÂf—'7EÆ–W#¢w&æFöÒrÒ“°¢Ò“° ¢—B‚wF†Ræ–6¶æÖRg&öÒF†R6Æ–Ò—2F†RÆ–W"æÖRBF†RF&ÆRÂvÖR×6VB¶W–VBgFW"F†R7F'BrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ²Æ“¢wF&ÆRrÒ’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢òòÆö&'’6VBæB3¢F†RF&ÆR6·2F†VÒ–çFòvÖR6VG2æB¢6öç7B¦VâÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Âæ–6¶æÖS¢r¦VârÒ’’æ§6öâ‚’’26VFVC°¢6öç7B÷F†W"Ò†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢2ÂFV6´–æFWƒ¢Âæ–6¶æÖS¢tærÒ’’æ§6öâ‚’’26VFVC°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ææÖW2’çFôWVÂ‡²ss¢t¦VârÂs2s¢tærÒ“°¢òòâV×G’æ–6¶æÖRvöW2&6²FòF†RFV6²w2æÖP¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢÷F†W"çFö¶VâÂæ–6¶æÖS¢rrÒ“°¢W‡V7B‚†v—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ’’ææÖW2’çFôWVÂ‡²ss¢t¦VârÒ“° ¢òòF†R&ööÒw2'VÆR7F'G2F†R†æB×Æ–VBF&ÆRÂF†÷Vv‚F†R&öG’FöW2æ÷BæÖR—@¢6öç7B7F'BÒv—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÒ“°¢W‡V7B‡7F'Bç7FGW2’çFô&Rƒ#“°¢6öç7B†÷7BÒ†÷7Döb‡&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’“°¢W‡V7B††÷7BævWE7FFR‚’çÆ’’çFô&R‚wF&ÆRr“°¢W‡V7B††÷7BævWE7FFR‚’çÆ–W'2æÖ‚‡’ÓâææÖR’’çFôWVÂ…²t¦VârÂ'VæFÆT6FÆör‚•³ÒææÖUÒ“°¢6öç7BÆö&'’Òv—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ“°¢W‡V7B†Æö&'’ææÖW2’çFôWVÂ‡²ss¢t¦VârÒ“°¢W‡V7B†Æö&'’ævÖSòå³ÓòææÖR’çFô&R‚t¦Vâr“°¢W‡V7B†¦Vâç6VB’çFô&Rƒ“°¢Ò“°§Ò“° ¦FW67&–&R‚uõ5B÷&öö×2ó¦–BöæW‡BrÂ‚’Óâ°¢G—RÆö&'’Ò°¢†6S¢7G&–æs°¢æÖW3¢&V6÷&CÇ7G&–ærÂ7G&–æsã°¢FV6µ–6·3¢&V6÷&CÇ7G&–ærÂçVÖ&W#ã°¢ö67Wæ7“¢²6VC¢çVÖ&W#²ö67W–VC¢&ööÆVâÕµÓ°¢Æ“¢7G&–æs°¢6VDÖ¢Væ¶æ÷vã°¢Ó°¢6öç7BÆö&'”öbÒ7–æ2†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂÆö&'•Fö¶Vã¢7G&–ær’Óâ†v—B†v—B6ÆÂ†VçbÂ÷&öö×2òG·&ööÔ–GÓöÆö&'“ÒG¶Æö&'•Fö¶VçÖ’’æ§6öâ‚’’2Æö&'“° ¢ò¢¢¦VâÂ&WFòæBæöâÆö&'’6VG2Â"æB2(	BvÖR6VG2ÂæB"â¢ğ¢7–æ2gVæ7F–öâF‡&VTEF†UF&ÆR†Vçc¢Vçb’°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÒÒ†v—B†v—B÷7B†VçbÂr÷&öö×2rÂ²Æ“¢wF&ÆRrÒ’’æ§6öâ‚’’2²&ööÔ–C¢7G&–æs²Æö&'•Fö¶Vã¢7G&–ærÓ°¢6öç7B¦VâÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢ÂFV6´–æFWƒ¢Âæ–6¶æÖS¢t¦VârÒ’’æ§6öâ‚’’26VFVC°¢6öç7B&WFòÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢"ÂFV6´–æFWƒ¢Âæ–6¶æÖS¢t&WFòrÒ’’æ§6öâ‚’’26VFVC°¢6öç7BæÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂ6VC¢2ÂFV6´–æFWƒ¢"Âæ–6¶æÖS¢tærÒ’’æ§6öâ‚’’26VFVC°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÒ’’ç7FGW2’çFô&Rƒ#“°¢6öç7B6ö6¶WG2ÒvÖU6ö6¶WG2†VçbÂ&ööÔ–BÂ³ÂÂ%Ò“°¢&WGW&â²&ööÔ–BÂÆö&'•Fö¶VâÂ¦VâÂ&WFòÂæÂ6ö6¶WG2Ó°¢Ğ¢6öç7BæW‡BÒ†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂ6VC¢çVÖ&W"ÂFö¶Vã¢7G&–ær’Óâ÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒöæW‡FÂ²6VBÂFö¶VâÒ“°¢6öç7B6öæ6VFRÒ†Vçc¢VçbÂ&ööÔ–C¢7G&–ærÂw3¢f¶U6ö6¶WBÂ6VC¢çVÖ&W"’Óà¢&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’ç&ööÒçvV%6ö6¶WDÖW76vR‡w22æWfW"Â¥4ôâç7G&–æv–g’‡²G—S¢v6öæ6VFRrÂ6VBÒ’“° ¢—B‚wv—G2f÷"F†RvÖRFòVæBÂæBç7vW'2öæÇ’6VBFö¶VâöbF†RvÖRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ¦VâÒÒv—BF‡&VTEF†UF&ÆR†Vçb“°¢W‡V7B‚†v—BæW‡B†VçbÂ&ööÔ–BÂÂÆö&'•Fö¶Vâ’’ç7FGW2’çFô&RƒC2“°¢W‡V7B‚†v—BæW‡B†VçbÂ&ööÔ–BÂÂ¦VâçFö¶Vâ’’ç7FGW2’çFô&RƒC2“°¢6öç7BV&Ç’Òv—BæW‡B†VçbÂ&ööÔ–BÂÂ¦VâçFö¶Vâ“°¢W‡V7B†V&Ç’ç7FGW2’çFô&RƒC’“°¢W‡V7B†v—BV&Ç’æ§6öâ‚’’çFôWVÂ‡²W'&÷#¢væ÷BÖ÷fW"rÒ“°¢Ò“° ¢—B‚wF¶W2F†Rf–æ—6†VBvÖR&6²FòF†Rv—F–ær&ööÓ¢v†ò—27F–ÆÂF†W&R¶VW26VBÂFV6²æBæ–6¶æÖS²6VBv’—2g&VRrÂ7–æ2‚’Óâ°¢6öç7BVçbÒÖVÖ÷'”Vçb‚“°¢6öç7B²&ööÔ–BÂÆö&'•Fö¶VâÂ¦VâÂ&WFòÂæÂ6ö6¶WG2ÒÒv—BF‡&VTEF†UF&ÆR†Vçb“°¢6öç7B·w3Âw3Âw3%ÒÒ6ö6¶WG3°¢v—B6öæ6VFR†VçbÂ&ööÔ–BÂw3Â“°¢v—B6öæ6VFR†VçbÂ&ööÔ–BÂw3"Â"“°¢W‡V7B††÷7Döb‡&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’’ævWE7FFR‚’æ÷fW"’çFôWVÂ‡²v–ææW#¢Ò“°¢òò&WFò6Æ÷6VBF†RF#²æÆ÷7B'WB—27F–ÆÂÆöö¶–ærBF†R&ö&@¢6öç7B²7FFRÒÒ&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’°¢7FFRç6ö6¶WG2ç7Æ–6R‡7FFRç6ö6¶WG2æ–æFW„öb‡w3’Â“° ¢6öç7B&W2Òv—BæW‡B†VçbÂ&ööÔ–BÂ"ÂæçFö¶Vâ“°¢W‡V7B‡&W2ç7FGW2’çFô&Rƒ#“°¢f÷"†6öç7Bw2öb·w3Âw3"Ò’°¢W‡V7B‡w2ç6VçBæB‚Ó’’çFôWVÂ‡²G—S¢væW‡DvÖRrÂ'“¢"Â&ööÔ–BÂÆö&'•Fö¶VâÒ“°¢W‡V7B‡w2æ6Æ÷6VB’çFôWVÂ‡²6öFS¢CCÂ&V6öã¢væW‡BvÖRrÒ“°¢Ğ ¢6öç7BÆö&'’Òv—BÆö&'”öb†VçbÂ&ööÔ–BÂÆö&'•Fö¶Vâ“°¢W‡V7B†Æö&'’’çFôÖF6„ö&¦V7B‡²†6S¢vÆö&'’rÂÆ“¢wF&ÆRrÂ6VDÖ¢çVÆÂÂæÖW3¢²ss¢t¦VârÂs2s¢tærÒÂFV6µ–6·3¢²ss¢Âs2s¢"ÒÒ“°¢W‡V7B†Æö&'’æö67Wæ7’æf–ÇFW"‚†ò’Óâòæö67W–VB’æÖ‚†ò’Óâòç6VB’’çFôWVÂ…³Â5Ò“°¢òòF†R6V6öæB6Æ–6²'&—fW2gFW"F†Rf—'7C¢æ÷F†–ærÆVgBFòFğ¢W‡V7B†v—B†v—BæW‡B†VçbÂ&ööÔ–BÂÂ¦VâçFö¶Vâ’’æ§6öâ‚’’çFôWVÂ‡²W'&÷#¢væ÷B×Æ––ærrÒ“° ¢òòF†Rv—F–ær&ööÒ&R×6VG2¦Vâ'’F†RFö¶Vâ—B¶WC²&WFòw2öÆBöæR6—G2öâg&VR6VBÂæ÷B†—0¢6öç7Bv–âÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢¦VâçFö¶VâÒ’’æ§6öâ‚’’26VFVBb²†6S¢7G&–ærÓ°¢W‡V7B†v–â’çFôÖF6„ö&¦V7B‡²6VC¢ÂFö¶Vã¢¦VâçFö¶VâÂ†6S¢vÆö&'’rÒ“°¢6öç7BÆFRÒ†v—B†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢&WFòçFö¶VâÒ’’æ§6öâ‚’’26VFVC°¢W‡V7B†ÆFRç6VB’çFô&Rƒ“°¢W‡V7B†ÆFRçFö¶Vâ’ææ÷BçFô&R†&WFòçFö¶Vâ“° ¢òòF†Rö&¦V7Bv¶W22v—F–ær&ööÒÂæBF†RæW‡B7F'B—2æWrvÖRv—F‚F†R¶WBFV6·2æBæÖW0¢v—Bv¶R†VçbÂ&ööÔ–B“°¢v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒö6Æ–ÖÂ²Æö&'•Fö¶VâÂFö¶Vã¢ÆFRçFö¶VâÂFV6´–æFWƒ¢2Âæ–6¶æÖS¢t&WFòrÒ“°¢W‡V7B‚†v—B÷7B†VçbÂ÷&öö×2òG·&ööÔ–GÒ÷7F'FÂ²Æö&'•Fö¶VâÒ’’ç7FGW2’çFô&Rƒ#“°¢6öç7BvÖRÒ†÷7Döb‡&öö×4öbævWB†Vçb’ævWB‡&ööÔ–B’’ævWE7FFR‚’°¢W‡V7B†vÖRæ÷fW"’çFô&TçVÆÂ‚“°¢W‡V7B†vÖRçÆ–W'2æÖ‚‡’ÓâææÖR’’çFôWVÂ…²t&WFòrÂt¦VârÂtæuÒ“°¢Ò“°§Ò“°