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
  /** how the table plays; set at create and changed by any seated claim, so everyone in the room sees it. Unset is the scripted game */
  play?: PlayMode;
  /** lobby seat → nickname from the claim (polimento §4.2); remapped to game seats after start, where it is `players[].name` */
  names?: Record<string, string>;
  /** lobby seat → said "Pronto"; the room starts when every occupied seat has. Cleared at start and by a rule change */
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
    // without waking the isolate, so a half-open socket can be detected — and the
    // isolate re-evicted for cost — without ever leaving hibernation. Deliberately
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
   * The host snapshot alone — presence bookkeeping, without counting as table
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
   * → straight back to it, nothing changes. Otherwise `takeover` sits on a
   * human seat from another device: the seat's token rotates, its old socket
   * closes with 4409 and the rest of the table hears `seatReclaimed`. Any human
   * seat can be taken, away or not — among friends a half-open socket that the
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
   * "Próxima partida" (polimento 1.10): a person at a finished game takes the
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
      phase: meta.phase,
      playerCount: plan.playerCount,
      botCount: plan.botGameSeats.length,
    });
    return { ok: true };
  }

  /** Who sits where in a running game, for the invite's "Voltar ao assento" — names and presence are public. */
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
      // Name/stats only — the client doesn't need the full CardDefinition[]/art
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
      // lobby seat → nickname; after start, keyed by game seat
      names: this.meta.names ?? {},
      // the room's rules, the same for everyone in it; `firstPlayer` null is a room from before they were shared (seat 0 starts)
      play: this.meta.play ?? 'scripted',
      firstPlayer: this.meta.firstPlayer ?? null,
      // lobby seat → said "Pronto"; null bot count fills every empty seat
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
      // Read-only — presence is lobby WebSocket, not GET heartbeat.
      return Response.json(this.lobbyPayload());
    }

    /**
     * Art for the pasted decks at this table (ADR-055). The client ships the
     * catalog bundles itself, so only a pasted list has art it cannot know —
     * without this a pasted deck plays as blank cards. Read-only, behind the
     * seat token: a seat gets its own deck's art and, of the others, only the
     * cards it already sees — the client asks again as more cards come into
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
        /** ADR-054: pasted decklist text, resolved against D1 — mutually exclusive with deckIndex */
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
      // the seat claim intact — "a pessoa continua sentada, só não tem deck
      // ainda" — same as any other invalid action not touching prior state.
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
      if (!this.meta) return Response.json({ error: 'no room' }, { status: 404 });
      let body: { seat?: number; token?: string } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'invalid json' }, { status: 400 });
      }
      return this.nextGame(body);
    }

    if (upgrade) {
      if (!this.meta) return this.expiredSocket();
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
        await this.persist();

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
      // a client that folds the deltas back in asks for them (host wireDelta.ts); an older tab gets full messages
      const delta = url.searchParams.get('wire') === 'delta';
      server.serializeAttachment({ kind: 'game', seat: seat as Seat, ...(delta ? { delta: true as const } : {}) } satisfies SeatAttachment);
      this.ensureLive();
      for (const old of stale) {
        try {
          old.close(4409, 'replaced');
        } catch {
          /* already closing */
        }
      }
      const wire = delta ? new WireDelta() : null;
      this.host.connect(seat as Seat, (message: FromWorker) => {
        try {
          server.send(JSON.stringify(wire ? wire.encode(message) : message));
        } catch {
          /* closing */
        }
      });
      await this.persist();
      edgeLog('room.ws.open', { roomId: roomIdOf(this.ctx), seat, kind: 'game' });
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (this.departed.has(ws)) return;
    if (this.unavailable) {
      try { ws.close(1011, 'room unavailable'); } catch { /* already closing */ }
      return;
    }
    if (await this.expireIfDue()) return;
    if (!this.meta) {
      ws.close(1001, 'room expired');
      return;
    }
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
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    const meta = this.meta;
    let peeked: unknown;
    try {
      peeked = JSON.parse(raw);
    } catch {
      /* routeSeatMessage below logs+replies the same way for bad JSON */
    }
    edgeLog('room.ws.message', { roomId: roomIdOf(this.ctx), seat, actionType: actionTypeOf(peeked) });

    const before = hostActivity(this.host);
    const botsBefore = meta.botSeats.length;
    const mutated = await routeSeatMessage(this.host, seat, raw, {
      makeBot: (target) => new LinearBot(target),
      onBotInstalled: (target) => {
        if (!meta.botSeats.includes(target)) meta.botSeats = [...meta.botSeats, target];
        meta.tokens[String(target)] = randomToken();
      },
      restartConfig: () => this.restartConfig(),
      reply: (m) => {
        try {
          ws.send(JSON.stringify(m));
        } catch {
          /* closing */
        }
      },
    });
    if (mutated) {
      const after = hostActivity(this.host);
      await this.persist(before.state !== after.state || before.controls !== after.controls || botsBefore !== meta.botSeats.length);
    }
  }

  async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    // Check the existing deadlines before treating a long-lived socket as gone:
    // its original lobby claim may be hours old, but it was present until now.
    if (this.unavailable || !this.meta || this.departed.has(ws) || await this.expireIfDue(Date.now(), false)) return;
    this.departed.add(ws);
    const att = readAttachment(ws);
    if (!att) return;
    edgeLog('room.ws.close', { roomId: roomIdOf(this.ctx), seat: att.seat, kind: att.kind });
    if (att.kind === 'game') {
      // getWebSockets() still lists `ws` itself here, mid-close — exclude it by
      // identity so a displaced socket's close doesn't clobber the sink that just
      // replaced it (I4, ADR-050).
      if (otherHoldsSeat(this.ctx.getWebSockets(), att.seat, ws)) return;
      await this.seatLeft(ws);
      return;
    }
    if (!this.meta || this.meta.phase !== 'lobby') return;
    // Reconnect grace — F5 keeps the seat; closing the tab drops after LOBBY_GRACE_MS.
    // Same identity-exclusion as above: `ws` is still in getWebSockets() here.
    if (otherHoldsSeat(this.ctx.getWebSockets(), att.seat, ws, 'lobby')) return;
    const dropAt = Date.now() + LOBBY_GRACE_MS;
    this.meta.lobbyGrace = { ...(this.meta.lobbyGrace ?? {}), [String(att.seat)]: dropAt };
    this.meta.lastSeen = { ...this.meta.lastSeen, [String(att.seat)]: Date.now() };
    await this.persist(false, ws);
    this.broadcastLobby();
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try { ws.close(1011, 'socket error'); } catch { /* already closed */ }
    await this.webSocketClose(ws, 1011, 'socket error', false);
  }

  /**
   * A game socket is gone. The isolate may have just woken from hibernation
   * for this close alone, with no sinks, so a plain `host.disconnect` would
   * tell nobody: rebuild the sinks from the sockets still open (all but this
   * one), which also broadcasts the new presence.
   */
  private async seatLeft(ws: WebSocket): Promise<void> {
    if (!this.host) return;
    this.reattachSinks(ws);
    const state = this.host.getState();
    await this.host.refreshRestart();
    // A completed restart is a new cycle, even if the final vote was a departure.
    await this.persist(state !== this.host.getState(), ws);
  }
}

export interface Env {
  ROOMS: DurableObjectNamespace;
  LIMITER: DurableObjectNamespace;
  BETA_HONORS?: DurableObjectNamespace;
  /** Close the beta to freeze recognition, preserving every participant and medal. */
  BETA_TESTING_OPEN?: string;
  BETA_FOUNDER_ACCOUNTS?: string;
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
  DISCORD_TRIAGE_CHANNEL_ID?: string;
  DISCORD_TAG_OPEN?: string;
  /** Release announcements (V1.6 fase 2, ADR-046). */
  DISCORD_NOVIDADES_CHANNEL_ID?: string;
  DISCORD_TAG_FIXED?: string;
  DISCORD_REPORTER_IDS?: string;
  /** CI-only `POST /release` secret (`X-Mesao-Release-Secret`), also in GitHub Actions; never on Pages. */
  RELEASE_SECRET?: string;
  /** V1.4 I1 (ADR-054): online decklist import resolves names against D1 — optional until `wrangler d1 create` + `pnpm cards:sync-d1` are run. */
  CARDS_DB?: D1Database;
}
