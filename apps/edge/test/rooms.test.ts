/**
 * The Worker's room routes end to end, with the Room Durable Object and the
 * rate limiter held in memory: what a client gets back when it opens a room,
 * claims a seat and asks for art.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGame, project, type GameState, type Seat } from '@mtg-runner/engine';
import type { Host, RewindAnchor } from '@mtg-runner/host';
import { bundleCatalog, roomConfig } from '../src/bundles';
import worker, { Room } from '../src/index';
import type { Env, RoomMeta } from '../src/room';
import { LOBBY_GRACE_MS } from '../src/lobby';
import { consume } from '../src/rateLimit';
import { GAME_EMPTY_MS, GAME_OVER_MS, LOBBY_EMPTY_MS, LOBBY_IDLE_MS, ROOM_TTL_MS } from '../src/ttl';

/** A Durable Object id: the room id is its string form. */
const objectId = (name: string) => ({ toString: () => name, equals: (o: { toString(): string }) => o.toString() === name, name });

/** A hibernatable socket as the room sees it: an attachment, what it was sent, how it was closed. */
class FakeSocket {
  sent: unknown[] = [];
  closed: { code: number; reason: string } | null = null;
  constructor(private att: unknown = null) {}
  accept() {}
  serializeAttachment(att: unknown) {
    this.att = att;
  }
  deserializeAttachment() {
    return this.att;
  }
  send(m: string) {
    this.sent.push(m === 'pong' ? m : JSON.parse(m));
  }
  close(code: number, reason: string) {
    this.closed = { code, reason };
  }
}

/** Storage and sockets outlive the object, as they do through hibernation: a second Room over the same pair is a wake-up. */
function memoryState(name: string, data = new Map<string, unknown>(), sockets: FakeSocket[] = []) {
  let ready: Promise<unknown> = Promise.resolve();
  let alarmAt: number | null = null;
  const state = {
    id: objectId(name),
    data,
    sockets,
    storage: {
      // one key gives the value; a list of keys gives a Map of those present
      get: async (key: string | string[]) =>
        Array.isArray(key)
          ? new Map(key.filter((k) => data.has(k)).map((k) => [k, structuredClone(data.get(k))]))
          : structuredClone(data.get(key)),
      put: async (key: string | Record<string, unknown>, value?: unknown) => {
        const entries = typeof key === 'string' ? { [key]: value } : key;
        for (const [k, v] of Object.entries(entries)) data.set(k, structuredClone(v));
      },
      delete: async (key: string | string[]) => {
        for (const k of Array.isArray(key) ? key : [key]) data.delete(k);
      },
      deleteAll: async () => data.clear(),
      setAlarm: async (at: number) => { alarmAt = at; },
      getAlarm: async () => alarmAt,
      deleteAlarm: async () => { alarmAt = null; },
    },
    getWebSockets: () => sockets,
    acceptWebSocket: (ws: FakeSocket) => { sockets.push(ws); },
    setWebSocketAutoResponse: () => {},
    blockConcurrencyWhile: (fn: () => Promise<unknown>) => (ready = fn()),
    ready: () => ready,
  };
  return state;
}

type MemoryRoom = { room: Room; ready: () => Promise<unknown>; state: ReturnType<typeof memoryState> };
const roomsOf = new WeakMap<Env, Map<string, MemoryRoom>>();

function memoryEnv(): Env {
  const rooms = new Map<string, MemoryRoom>();
  let next = 0;
  const env = {} as Env;
  Object.assign(env, {
    ROOMS: {
      newUniqueId: () => objectId(`room${next++}`),
      idFromString: (s: string) => {
        if (!/^room\d+$/.test(s)) throw new Error('invalid id');
        return objectId(s);
      },
      get: (id: { toString(): string }) => {
        const name = id.toString();
        if (!rooms.has(name)) {
          const state = memoryState(name);
          rooms.set(name, { room: new Room(state as never, env), ready: state.ready, state });
        }
        const { room, ready } = rooms.get(name)!;
        // workerd holds every request until the constructor's load settles
        return { fetch: async (req: Request) => (await ready(), room.fetch(req)) };
      },
    },
    LIMITER: {
      idFromName: (name: string) => objectId(name),
      get: () => ({ fetch: async () => Response.json({ ok: true }) }),
    },
  });
  roomsOf.set(env, rooms);
  return env;
}

/** Wake the room's object again over the storage and sockets it left behind. */
async function wake(env: Env, roomId: string): Promise<MemoryRoom> {
  const old = roomsOf.get(env)!.get(roomId)!;
  const state = memoryState(roomId, old.state.data, old.state.sockets);
  const woken = { room: new Room(state as never, env), ready: state.ready, state };
  await woken.ready();
  roomsOf.get(env)!.set(roomId, woken);
  return woken;
}

const call = (env: Env, path: string, init?: RequestInit) => worker.fetch(new Request(`https://edge.example${path}`, init), env);
const rawPost = (env: Env, path: string, body: unknown) =>
  call(env, path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/**
 * Every seat said "Pronto", without the claim that would start the room on
 * the last one: the tests that drive `/start` are about what comes after it.
 * The "Pronto" tests below use `rawPost` and real claims.
 */
function everyoneSaidReady(env: Env, path: string) {
  const id = path.match(/^\/rooms\/([^/]+)\/start$/)?.[1];
  const m = id ? roomsOf.get(env)?.get(id) : undefined;
  const meta = m && (m.room as unknown as { meta: RoomMeta | null }).meta;
  if (meta) meta.ready = Object.fromEntries([0, 1, 2, 3].map((s) => [String(s), true as const]));
}
const post = (env: Env, path: string, body: unknown) => {
  everyoneSaidReady(env, path);
  return rawPost(env, path, body);
};

beforeAll(() => {
  // the platform's hibernation ping/pong pair, absent outside workerd
  (globalThis as Record<string, unknown>).WebSocketRequestResponsePair ??= class {
    constructor(
      readonly request: string,
      readonly response: string,
    ) {}
  };
});

describe('POST /rooms', () => {
  it('opens a room without handing out any seat token', async () => {
    const env = memoryEnv();
    const res = await post(env, '/rooms', {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ roomId: 'room0', phase: 'lobby' });
    expect(typeof body.lobbyToken).toBe('string');
    expect(body).not.toHaveProperty('seats');
    expect(JSON.stringify(body)).not.toMatch(/token=|"token"/);
    expect(body).not.toHaveProperty('seed');
  });

  it('the creator gets its own seat token on claim, like everyone else', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
    const claim = await post(env, `/rooms/${roomId}/claim`, { lobbyToken });
    expect(claim.status).toBe(200);
    const seat = (await claim.json()) as { seat: number; token: string; url: string };
    expect(seat.token).toMatch(/\S{16,}/);
    expect(seat.url).toBe(`wss://edge.example/rooms/${roomId}?seat=${seat.seat}&token=${seat.token}`);
  });

  it('never writes the room seed to the log', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
      const env = memoryEnv();
      const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
      await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0 });
      await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 1 });
      await post(env, `/rooms/${roomId}/start`, { lobbyToken, botCount: 0 });
    } finally {
      spy.mockRestore();
    }
    expect(lines.some((l) => l.includes('room.init'))).toBe(true);
    for (const line of lines) expect(JSON.parse(line)).not.toHaveProperty('seed');
  });
});

describe('beta traffic limits and private triage', () => {
  afterEach(() => vi.unstubAllGlobals());

  function betaEnv() {
    const env = memoryEnv();
    env.DISCORD_TRIAGE_CHANNEL_ID = '123';
    env.DISCORD_BOT_TOKEN = 'bot-test';
    env.GITHUB_REPO = 'owner/public';
    env.GITHUB_TOKEN = 'github-test';
    const windows = new Map<string, number[]>();
    const limit = vi.fn(async (bucket: string, request: Request) => {
      const { key, now, limit, windowMs } = await request.json() as { key: string; now: number; limit: number; windowMs: number };
      const id = `${bucket}/${key}`;
      const result = consume(windows.get(id) ?? [], now, limit, windowMs);
      windows.set(id, result.stamps);
      return Response.json(result);
    });
    env.LIMITER = {
      idFromName: objectId,
      get: (id: { toString(): string }) => ({ fetch: (request: Request) => limit(id.toString(), request) }),
    } as unknown as Env['LIMITER'];
    return { env, limit };
  }

  const feedback = (env: Env, client = 1, body: unknown = { kind: 'bug', title: 't', body: 'diagnostic' }) =>
    call(env, '/feedback', { method: 'POST', headers: { 'CF-Connecting-IP': `192.0.2.${client}` }, body: JSON.stringify(body) });

  it('sends the report only to staff and returns a receipt without a link', async () => {
    const { env } = betaEnv();
    const external = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: '987654321098765432' }));
    vi.stubGlobal('fetch', external);
    const res = await feedback(env, 1, { kind: 'bug', title: 't', summary: '<@123>', body: 'diagnostic' });
    expect(await res.json()).toEqual({ triageId: '987654321098765432' });
    expect(external).toHaveBeenCalledTimes(1);
    expect(external).toHaveBeenCalledWith('https://discord.com/api/v10/channels/123/messages', expect.objectContaining({ method: 'POST' }));
    const form = external.mock.calls[0]![1].body as FormData;
    expect(JSON.parse(form.get('payload_json') as string)).toMatchObject({ allowed_mentions: { parse: [] }, flags: 4 });
    expect(await (form.get('files[0]') as File).text()).toContain('diagnostic');
  });

  it('fails closed when the triage channel is a public integration destination', async () => {
    const { env } = betaEnv();
    env.DISCORD_FORUM_CHANNEL_ID = env.DISCORD_TRIAGE_CHANNEL_ID;
    const external = vi.fn();
    vi.stubGlobal('fetch', external);
    expect((await feedback(env)).status).toBe(501);
    expect(external).not.toHaveBeenCalled();
  });

  it('limits feedback across clients, and invalid reports leave the shared quota untouched', async () => {
    const { env, limit } = betaEnv();
    const external = vi.fn(async () => Response.json({ id: '987' }));
    vi.stubGlobal('fetch', external);
    expect((await feedback(env, 100, {})).status).toBe(400);
    expect(limit.mock.calls.map(([bucket]) => bucket)).toEqual(['post-feedback']);
    const reports = await Promise.all(Array.from({ length: 33 }, (_, i) => feedback(env, i + 1)));
    expect(reports.filter((res) => res.status === 200)).toHaveLength(30);
    expect(reports.filter((res) => res.status === 429)).toHaveLength(3);
    expect(external).toHaveBeenCalledTimes(30);
  });

  it('bounds room creation across clients before instantiating a room', async () => {
    const { env } = betaEnv();
    const rooms = await Promise.all(Array.from({ length: 63 }, (_, i) => call(env, '/rooms', {
      method: 'POST', headers: { 'CF-Connecting-IP': `192.0.2.${i + 1}` }, body: '{}',
    })));
    expect(rooms.filter((res) => res.status === 200)).toHaveLength(60);
    expect(rooms.filter((res) => res.status === 429)).toHaveLength(3);
    expect(roomsOf.get(env)?.size).toBe(60);
  });
});

describe('POST /rooms/:id/claim with a pasted decklist', () => {
  /** A limiter that records each bucket it is asked about and refuses `deny`. */
  function limitedEnv(deny: string) {
    const env = memoryEnv();
    const asked: string[] = [];
    env.LIMITER = {
      idFromName: (name: string) => objectId(name),
      get: (id: { toString(): string }) => ({
        fetch: async () => {
          asked.push(id.toString());
          return Response.json(id.toString() === deny ? { ok: false, stamps: [], retryAfterMs: 60_000 } : { ok: true, stamps: [] });
        },
      }),
    } as unknown as Env['LIMITER'];
    return { env, asked };
  }

  it('spends the same budget as POST /decks/resolve', async () => {
    const { env, asked } = limitedEnv('post-decks-resolve');
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
    const limited = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, decklistText: '1 Forest' });
    expect(limited.status).toBe(429);
    expect(asked).toContain('post-decks-resolve');
    // the refused call sat nobody
    const lobby = (await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json()) as { occupancy: { occupied: boolean }[] };
    expect(lobby.occupancy.every((s) => !s.occupied)).toBe(true);
  });

  it('a claim without a decklist does not touch that budget', async () => {
    const { env, asked } = limitedEnv('post-decks-resolve');
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
    const claim = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0 });
    expect(claim.status).toBe(200);
    expect(asked).not.toContain('post-decks-resolve');
  });
});

describe('POST /release', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is refused when it came through the Pages proxy: only CI announces', async () => {
    const env = { ...memoryEnv(), GITHUB_TOKEN: 'ghp_test', GITHUB_REPO: 'daniel/mtg-runner', DISCORD_BOT_TOKEN: 'bot_test', DISCORD_NOVIDADES_CHANNEL_ID: '111' };
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const res = await call(env, '/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mesao-Via': 'pages' },
      body: JSON.stringify({ version: '9.9.9', since: '2026-01-01T00:00:00.000Z', highlights: ['qualquer coisa'] }),
    });
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  const announcing = (headers: Record<string, string>) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ version: '9.9.9', since: '2026-01-01T00:00:00.000Z', highlights: ['qualquer coisa'] }),
  });
  const releaseEnv = (extra: Partial<Env> = {}): Env => ({
    ...memoryEnv(),
    EDGE_PROXY_SECRET: 's3cret',
    GITHUB_TOKEN: 'ghp_test',
    GITHUB_REPO: 'daniel/mtg-runner',
    DISCORD_BOT_TOKEN: 'bot_test',
    DISCORD_NOVIDADES_CHANNEL_ID: '111',
    ...extra,
  });

  it('is refused with only the proxy secret and no marker, as an older Pages proxy forwards it', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const res = await call(releaseEnv({ RELEASE_SECRET: 'r3lease' }), '/release', announcing({ 'X-Mesao-Proxy-Secret': 's3cret' }));
    expect(res.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('is refused while the Worker has no release secret, whatever the caller sends', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const res = await call(
      releaseEnv(),
      '/release',
      announcing({ 'X-Mesao-Proxy-Secret': 's3cret', 'X-Mesao-Release-Secret': 's3cret' }),
    );
    expect(res.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('announces when CI sends its own release secret', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const res = await call(
      releaseEnv({ RELEASE_SECRET: 'r3lease' }),
      '/release',
      announcing({ 'X-Mesao-Proxy-Secret': 's3cret', 'X-Mesao-Release-Secret': 'r3lease' }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ announced: true });
  });

  it('still announces with Access JWT configured — CI has no player session', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const res = await call(
      releaseEnv({
        RELEASE_SECRET: 'r3lease',
        ACCESS_TEAM_DOMAIN: 'mesao.cloudflareaccess.com',
        ACCESS_AUD: 'aud-from-pages-app',
      }),
      '/release',
      announcing({ 'X-Mesao-Proxy-Secret': 's3cret', 'X-Mesao-Release-Secret': 'r3lease' }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ announced: true });
  });
});

describe('GET /rooms/:id/art', () => {
  it('answers the seat token, not the lobby token everyone shares', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
    const seat = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json()) as { seat: number; token: string };
    const byLobby = await call(env, `/rooms/${roomId}/art?lobby=${lobbyToken}`);
    expect(byLobby.status).toBe(403);
    const bySeat = await call(env, `/rooms/${roomId}/art?seat=${seat.seat}&token=${seat.token}`);
    expect(bySeat.status).toBe(200);
    // no deck picked yet: no art to send and no tokens or counters to suggest
    expect(await bySeat.json()).toEqual({ art: {}, artBack: {}, printArt: {}, printArtBack: {}, tokens: [], emblems: [], counters: [] });
    const wrongSeat = await call(env, `/rooms/${roomId}/art?seat=${(seat.seat + 1) % 4}&token=${seat.token}`);
    expect(wrongSeat.status).toBe(403);
  });
});

type Seated = { seat: number; token: string; url: string };

/** A hand-played table with `n` people on catalog decks, already started. */
async function startedTable(env: Env, n: number) {
  const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
  const seats: Seated[] = [];
  for (let i = 0; i < n; i++) seats.push((await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: i })).json()) as Seated);
  const start = await post(env, `/rooms/${roomId}/start`, { lobbyToken, play: 'table' });
  expect(start.status).toBe(200);
  return { roomId, lobbyToken, seats };
}

/** Game sockets the platform holds for the room, one per seat, as if each had connected. */
function gameSockets(env: Env, roomId: string, seats: number[]): FakeSocket[] {
  const { state } = roomsOf.get(env)!.get(roomId)!;
  const made = seats.map((seat) => new FakeSocket({ kind: 'game', seat }));
  state.sockets.push(...made);
  return made;
}

type PresenceMsg = { type: 'presence'; away: number[]; since: Record<string, number> };
const presences = (ws: FakeSocket) => ws.sent.filter((m): m is PresenceMsg => (m as { type?: string }).type === 'presence');

describe('POST /rooms/:id/claim after the start', () => {
  it('a saved token goes back to its seat; no token is told the game started', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, seats } = await startedTable(env, 2);
    const back = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seats[1]!.token });
    expect(back.status).toBe(200);
    expect(await back.json()).toMatchObject({ seat: 1, token: seats[1]!.token, phase: 'playing', url: seats[1]!.url });

    const fresh = await post(env, `/rooms/${roomId}/claim`, { lobbyToken });
    expect(fresh.status).toBe(409);
    expect(await fresh.json()).toEqual({ error: 'started' });
  });

  it('takeover rotates the seat token, drops its old socket with 4409 and tells the rest of the table', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, seats } = await startedTable(env, 2);
    const [ws0, ws1] = gameSockets(env, roomId, [0, 1]);

    const res = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 1, takeover: true });
    expect(res.status).toBe(200);
    const taken = (await res.json()) as Seated;
    expect(taken.seat).toBe(1);
    expect(taken.token).not.toBe(seats[1]!.token);
    expect(taken.url).toBe(`wss://edge.example/rooms/${roomId}?seat=1&token=${taken.token}`);

    expect(ws1!.closed).toEqual({ code: 4409, reason: 'replaced' });
    expect(ws0!.sent).toContainEqual({ type: 'seatReclaimed', seat: 1 });
    expect(ws1!.sent).toEqual([]);

    // the old browser's token no longer holds the seat
    const stale = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seats[1]!.token });
    expect(await stale.json()).toEqual({ error: 'started' });
    const upgrade = await call(env, `/rooms/${roomId}?seat=1&token=${seats[1]!.token}`, { headers: { Upgrade: 'websocket' } });
    expect(upgrade.status).toBe(403);
  });

  it('refuses a takeover of a seat that is not a person at the table', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await startedTable(env, 2);
    const res = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 3, takeover: true });
    expect(res.status).toBe(400);
  });

  it('the invite sees who sits where in the running game', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await startedTable(env, 2);
    gameSockets(env, roomId, [0]);
    const lobby = (await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json()) as { game: unknown[] };
    expect(lobby.game).toEqual([
      expect.objectContaining({ seat: 0, bot: false, lost: false, connected: true, awaySince: null }),
      expect.objectContaining({ seat: 1, bot: false, lost: false, connected: false, awaySince: null }),
    ]);
  });
});

describe('a pasted decklist still resolving when the room changes', () => {
  const origin = 1_800_000_000_000;
  const storedMeta = (env: Env, roomId: string) => roomsOf.get(env)!.get(roomId)!.state.data.get('meta') as RoomMeta;

  /**
   * A D1 that knows one invented card and holds the name lookup until
   * `release()`; `reached` settles once a claim is waiting on it.
   */
  function slowCards(env: Env) {
    let release!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const reached = new Promise<void>((r) => { arrived = r; });
    const card = { oracleId: 'harbor-lantern', name: 'Harbor Lantern', faces: [{ name: 'Harbor Lantern', types: ['Artifact'], subtypes: [], supertypes: [], typeLine: 'Artifact' }] };
    type Stmt = { sql: string; args: unknown[] };
    const make = (sql: string, args: unknown[]): Stmt & { bind: (...next: unknown[]) => Stmt } => ({ sql, args, bind: (...next) => make(sql, next) });
    env.CARDS_DB = {
      prepare: (sql: string) => make(sql, []),
      batch: async (stmts: Stmt[]) => {
        if (!stmts[0]?.sql.includes('card_names')) return stmts.map(() => ({ results: [] }));
        arrived();
        await gate;
        const row = { oracle_id: card.oracleId, name: card.name, definition_json: JSON.stringify(card), art: null, art_back: null };
        return stmts.map((s) => ({ results: s.args[0] === 'harbor lantern' ? [row] : [] }));
      },
    } as unknown as D1Database;
    return { release, reached };
  }

  afterEach(() => vi.useRealTimers());

  it('a start during the wait answers with the claimant\'s own game seat and token and writes no deck', async () => {
    const env = memoryEnv();
    const cards = slowCards(env);
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
    // lobby seats 1 and 3 pack into game seats 0 and 1: lobby seat 1 is Ana's game seat afterwards
    const jean = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 1, deckIndex: 0 })).json()) as Seated;
    const ana = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 3, deckIndex: 1 })).json()) as Seated;

    const pending = post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: jean.token, decklistText: '1 Harbor Lantern' });
    await cards.reached;
    expect((await post(env, `/rooms/${roomId}/start`, { lobbyToken, botCount: 0 })).status).toBe(200);
    expect(storedMeta(env, roomId).seatMap).toEqual({ '1': 0, '3': 1 });
    cards.release();

    const res = await pending;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ seat: 0, token: jean.token, phase: 'playing' });
    expect(JSON.stringify(body)).not.toContain(ana.token);
    const meta = storedMeta(env, roomId);
    expect(meta.deckPicks).toEqual({ '0': 0, '1': 1 });
    expect(meta.customDecks).toEqual({});
  });

  it('in a scripted room where bots fill the empty seats, the claimant keeps the same seat number', async () => {
    const env = memoryEnv();
    const cards = slowCards(env);
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };
    const ana = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 0, deckIndex: 0 })).json()) as Seated;
    const jean = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 1, deckIndex: 1 })).json()) as Seated;

    const pending = post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: jean.token, decklistText: '1 Harbor Lantern' });
    await cards.reached;
    expect((await post(env, `/rooms/${roomId}/start`, { lobbyToken })).status).toBe(200);
    expect(storedMeta(env, roomId).botSeats).toEqual([2, 3]);
    cards.release();

    const res = await pending;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ seat: 1, token: jean.token, phase: 'playing' });
    expect(JSON.stringify(body)).not.toContain(ana.token);
    const meta = storedMeta(env, roomId);
    expect(meta.deckPicks).toEqual({ '0': 0, '1': 1 });
    expect(meta.customDecks).toEqual({});
  });

  it('a seat dropped and taken by someone else meanwhile is refused, with nobody else\'s token', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(origin);
    const env = memoryEnv();
    const cards = slowCards(env);
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };

    const pending = post(env, `/rooms/${roomId}/claim`, { lobbyToken, decklistText: '1 Harbor Lantern' });
    await cards.reached;
    // the claim's 45-second reservation lapses; the next request drops it and Ana sits there
    vi.setSystemTime(origin + 45_000);
    const ana = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 1 })).json()) as Seated;
    expect(ana.seat).toBe(0);
    cards.release();

    const res = await pending;
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toEqual({ error: 'taken' });
    expect(JSON.stringify(body)).not.toContain(ana.token);
    const meta = storedMeta(env, roomId);
    expect(meta.tokens['0']).toBe(ana.token);
    expect(meta.deckPicks).toEqual({ '0': 1 });
    expect(meta.customDecks).toEqual({});
  });

  it('a seat dropped meanwhile that nobody took sits the claimant back down', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(origin);
    const env = memoryEnv();
    const cards = slowCards(env);
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };

    const pending = post(env, `/rooms/${roomId}/claim`, { lobbyToken, decklistText: '1 Harbor Lantern' });
    await cards.reached;
    vi.setSystemTime(origin + 45_000);
    // any request drops the lapsed reservation and rotates the seat's token
    expect((await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).status).toBe(200);
    expect(storedMeta(env, roomId).lastSeen).toEqual({});
    cards.release();

    const res = await pending;
    expect(res.status).toBe(200);
    const seat = (await res.json()) as Seated & { phase: string };
    expect(seat).toMatchObject({ seat: 0, phase: 'lobby' });
    const meta = storedMeta(env, roomId);
    expect(seat.token).toBe(meta.tokens['0']);
    expect(meta.customDecks['0']?.list.cards).toEqual([{ oracleId: 'harbor-lantern', count: 1 }]);
    // reserved again, so the next claim cannot be handed the same token
    const lobby = (await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json()) as { occupancy: { seat: number; occupied: boolean }[] };
    expect(lobby.occupancy.find((s) => s.seat === 0)?.occupied).toBe(true);
    const next = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json()) as Seated;
    expect(next.seat).toBe(1);
    expect(next.token).not.toBe(seat.token);
  });

  it('a room that expired meanwhile answers 404', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(origin);
    const env = memoryEnv();
    const cards = slowCards(env);
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', {})).json()) as { roomId: string; lobbyToken: string };

    const pending = post(env, `/rooms/${roomId}/claim`, { lobbyToken, decklistText: '1 Harbor Lantern' });
    await cards.reached;
    vi.setSystemTime(origin + 45_000 + LOBBY_EMPTY_MS);
    expect((await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).status).toBe(404);
    cards.release();

    const res = await pending;
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'no room' });
  });
});

describe('presence when a game socket closes', () => {
  it('reaches the others even when the object just woke from hibernation with no sinks', async () => {
    const env = memoryEnv();
    const { roomId } = await startedTable(env, 3);
    const [ws0, ws1, ws2] = gameSockets(env, roomId, [0, 1, 2]);
    // the seats connected, then the object hibernated; a message wakes it and
    // rebuilds the sinks, so every seat counts as having connected
    const first = await wake(env, roomId);
    await first.room.webSocketMessage(ws0 as never, 'not json');
    await first.room.webSocketClose(ws2 as never, 1001, 'gone', true);
    expect(presences(ws0!).at(-1)?.away).toEqual([2]);

    // hibernation: the sockets stay, the object and its sinks go
    first.state.sockets.splice(first.state.sockets.indexOf(ws2!), 1);
    const woken = await wake(env, roomId);
    ws0!.sent = [];
    await woken.room.webSocketClose(ws1 as never, 1001, 'gone', true);

    const last = presences(ws0!).at(-1);
    expect(last?.away).toEqual([1, 2]);
    expect(Object.keys(last!.since).sort()).toEqual(['1', '2']);
    // the open socket already had the board: only presence went out
    expect(ws0!.sent.every((m) => (m as { type: string }).type === 'presence')).toBe(true);
  });
});

type Sent = { type: string; anchors?: RewindAnchor[]; id?: number; outcome?: string };
const sentOf = (ws: FakeSocket) => ws.sent as Sent[];
const hostOf = (m: MemoryRoom) => (m.room as unknown as { host: Host }).host;

describe('room lifecycle', () => {
  /** The server end of the last upgrade, whether or not the room kept it. */
  let lastServer: FakeSocket | null = null;
  const origin = 1_800_000_000_000;
  const metaOf = (m: MemoryRoom) => m.state.data.get('meta') as RoomMeta;
  const current = (env: Env, roomId: string) => roomsOf.get(env)!.get(roomId)!;
  const at = (ms: number) => vi.setSystemTime(origin + ms);
  const message = (m: MemoryRoom, ws: FakeSocket, value: unknown) => m.room.webSocketMessage(ws as never, JSON.stringify(value));
  const open = async (env: Env, roomId: string, seat: Seated) => {
    const res = await call(env, `/rooms/${roomId}?seat=${seat.seat}&token=${seat.token}`, { headers: { Upgrade: 'websocket' } });
    expect(res.status).toBe(101);
    return current(env, roomId).state.sockets.at(-1)!;
  };
  const leave = async (m: MemoryRoom, ws: FakeSocket) => {
    await m.room.webSocketClose(ws as never, 1000, '', true);
    m.state.sockets.splice(m.state.sockets.indexOf(ws), 1);
  };
  const lobby = async (env: Env) => {
    const created = await (await post(env, '/rooms', {})).json() as { roomId: string; lobbyToken: string };
    return { ...created, m: current(env, created.roomId) };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    at(0);
    // Only the upgrade envelope is faked; auth, attachment, presence and lifecycle
    // run through the real Room handlers, including the mid-close socket listing.
    const NativeResponse = Response;
    vi.stubGlobal('Response', class extends NativeResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init?.status === 101 ? { ...init, status: 200 } : init);
        if (init?.status === 101) Object.defineProperty(this, 'status', { value: 101 });
      }
    });
    vi.stubGlobal('WebSocketPair', class {
      0 = new FakeSocket();
      1 = new FakeSocket();
      constructor() {
        lastServer = this[1];
      }
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('expires a never-used lobby at five minutes and deletes storage/alarm idempotently', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    expect(await m.state.storage.getAlarm()).toBe(origin + LOBBY_EMPTY_MS);
    at(LOBBY_EMPTY_MS - 1);
    await m.room.alarm();
    expect((await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).status).toBe(200);
    at(LOBBY_EMPTY_MS);
    await m.room.alarm();
    expect(m.state.data.size).toBe(0);
    expect(await m.state.storage.getAlarm()).toBeNull();
    await m.room.alarm();
    expect((await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).status).toBe(404);
  });

  it('waits 45 seconds for an initial claim, cleans it without activity, then expires five minutes later', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0, nickname: 'Ana' })).json() as Seated;
    expect(metaOf(m).emptySince).toBeNull();
    expect(await m.state.storage.getAlarm()).toBe(origin + 45_000);
    at(44_999);
    await m.room.alarm();
    expect(metaOf(m).tokens['0']).toBe(seat.token);
    at(45_000);
    await m.room.alarm();
    expect(metaOf(m)).toMatchObject({ lastActiveAt: origin, emptySince: origin + 45_000, lastSeen: {}, names: {}, deckPicks: {} });
    expect(metaOf(m).tokens['0']).not.toBe(seat.token);
    expect(await m.state.storage.getAlarm()).toBe(origin + 45_000 + LOBBY_EMPTY_MS);
    at(45_000 + LOBBY_EMPTY_MS - 1);
    await m.room.alarm();
    expect(m.state.data.has('meta')).toBe(true);
    at(45_000 + LOBBY_EMPTY_MS);
    await m.room.alarm();
    expect(m.state.data.size).toBe(0);
  });

  it('uses the real reservation deadline even when cleanup and the expiry alarm are delayed', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken });
    at(45_000 + LOBBY_EMPTY_MS);
    expect((await post(env, `/rooms/${roomId}/claim`, { lobbyToken, nickname: 'late' })).status).toBe(404);
    expect(m.state.data.size).toBe(0);
  });

  it('preserves the disconnect grace; refreshing HTTP does not extend it or count as activity', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0 })).json() as Seated;
    const ws = await open(env, roomId, seat);
    at(10 * 60_000);
    await leave(m, ws);
    expect(await m.state.storage.getAlarm()).toBe(origin + 10 * 60_000 + LOBBY_GRACE_MS);
    at(10 * 60_000 + 20_000);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seat.token, deckIndex: 0 });
    expect(metaOf(m).lastActiveAt).toBe(origin);
    expect(metaOf(m).lobbyGrace?.['0']).toBe(origin + 10 * 60_000 + LOBBY_GRACE_MS);
    at(10 * 60_000 + LOBBY_GRACE_MS);
    await m.room.alarm();
    expect(metaOf(m).emptySince).toBe(origin + 10 * 60_000 + LOBBY_GRACE_MS);
    expect(metaOf(m).lastSeen).toEqual({});
  });

  it('a lobby reconnect cancels absence without renewing activity, and a new departure gets a fresh grace', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json() as Seated;
    const ws = await open(env, roomId, seat);
    at(1000);
    await leave(m, ws);
    at(20_000);
    const back = await open(env, roomId, seat);
    expect(metaOf(m)).toMatchObject({ emptySince: null, lastActiveAt: origin, lobbyGrace: {} });
    at(30_000);
    await leave(m, back);
    expect(metaOf(m).lobbyGrace?.['0']).toBe(origin + 30_000 + LOBBY_GRACE_MS);
    await m.room.webSocketClose(back as never, 1000, '', true);
    expect(metaOf(m).lobbyGrace?.['0']).toBe(origin + 30_000 + LOBBY_GRACE_MS);
  });

  it('holds a reloading seat, its deck and its token for a minute, past the 45-second occupancy', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const ana = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 0, deckIndex: 0, nickname: 'Ana' })).json() as Seated;
    const ws = await open(env, roomId, ana);
    at(1000);
    await leave(m, ws);
    expect(LOBBY_GRACE_MS).toBe(60_000);
    // a slow phone is still loading the app; someone else asks for that seat
    at(1000 + 50_000);
    expect((await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 0 })).status).toBe(409);
    const other = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json() as Seated;
    expect(other.seat).not.toBe(0);
    const view = await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json() as { occupancy: { seat: number; occupied: boolean }[] };
    expect(view.occupancy[0]!.occupied).toBe(true);
    // the phone comes back at 59 seconds with everything it had
    at(1000 + 59_000);
    const back = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: ana.token });
    expect(await back.json()).toMatchObject({ seat: 0, token: ana.token, deckIndex: 0 });
    await open(env, roomId, ana);
    expect(metaOf(m).names?.['0']).toBe('Ana');
  });

  it('frees the seat once the minute is over', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const ana = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 0, deckIndex: 0 })).json() as Seated;
    const ws = await open(env, roomId, ana);
    at(1000);
    await leave(m, ws);
    at(1000 + LOBBY_GRACE_MS);
    await m.room.alarm();
    const taken = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 0 })).json() as Seated & { deckIndex: number | null };
    expect(taken.seat).toBe(0);
    expect(taken.token).not.toBe(ana.token);
    expect(taken.deckIndex).toBeNull();
  });

  it('expires an occupied lobby at 30 idle minutes despite reads, heartbeats and saved-token claims', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json() as Seated;
    const ws = await open(env, roomId, seat);
    at(LOBBY_IDLE_MS - 1);
    await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seat.token });
    await m.room.webSocketMessage(ws as never, 'ping');
    expect(metaOf(m).lastActiveAt).toBe(origin);
    at(LOBBY_IDLE_MS);
    await m.room.alarm();
    expect(ws.closed).toEqual({ code: 1001, reason: 'room expired' });
    expect(m.state.data.size).toBe(0);
  });

  it('renews activity on effective lobby changes and new human occupancy, not rejected or identical claims', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0 })).json() as Seated;
    await open(env, roomId, seat);
    at(1000);
    expect((await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seat.token, play: 'wrong' })).status).toBe(400);
    expect(metaOf(m).lastActiveAt).toBe(origin);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seat.token, nickname: 'Ana', play: 'table', firstPlayer: 'd20', deckIndex: 1 });
    expect(metaOf(m).lastActiveAt).toBe(origin + 1000);
    at(2000);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seat.token, nickname: ' Ana ', play: 'table', firstPlayer: 'd20', deckIndex: 1 });
    expect(metaOf(m).lastActiveAt).toBe(origin + 1000);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken });
    expect(metaOf(m).lastActiveAt).toBe(origin + 2000);
  });

  it('starts the empty-game window on start; old lobby sockets and bots do not keep the game present', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0 })).json() as Seated;
    await open(env, roomId, seat);
    at(1000);
    await post(env, `/rooms/${roomId}/start`, { lobbyToken });
    expect(metaOf(m)).toMatchObject({ phase: 'playing', emptySince: origin + 1000, lastActiveAt: origin + 1000 });
    at(1000 + GAME_EMPTY_MS - 1);
    await m.room.alarm();
    expect(m.state.data.has('meta')).toBe(true);
    at(1000 + GAME_EMPTY_MS);
    await m.room.alarm();
    expect(m.state.data.size).toBe(0);
  });

  it('cancels game absence on reconnect; displacing a socket cannot clobber the new presence or renew activity', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const m = current(env, roomId);
    const first = await open(env, roomId, seats[0]!);
    at(1000);
    await leave(m, first);
    expect(metaOf(m).emptySince).toBe(origin + 1000);
    at(GAME_EMPTY_MS);
    const back = await open(env, roomId, seats[0]!);
    expect(metaOf(m)).toMatchObject({ emptySince: null, lastActiveAt: origin });
    at(GAME_EMPTY_MS + 1000);
    const replacement = await open(env, roomId, seats[0]!);
    await leave(m, back);
    expect(metaOf(m).emptySince).toBeNull();
    await leave(m, replacement);
    expect(metaOf(m).emptySince).toBe(origin + GAME_EMPTY_MS + 1000);
  });

  it('keeps game inactivity at six hours, including after hibernation, and rejects a late action before mutation', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const ws = await open(env, roomId, seats[0]!);
    at(ROOM_TTL_MS - 1);
    const m = await wake(env, roomId);
    await m.room.alarm();
    expect(metaOf(m).lastActiveAt).toBe(origin);
    expect(await m.state.storage.getAlarm()).toBe(origin + ROOM_TTL_MS);
    at(ROOM_TTL_MS);
    await message(m, ws, { type: 'concede', seat: 0 });
    expect(m.state.data.size).toBe(0);
    expect(ws.closed).toEqual({ code: 1001, reason: 'room expired' });
    await leave(m, ws);
    expect(m.state.data.size).toBe(0);
  });

  it('does not renew activity on errors, takeover or duplicate policy; accepted decisions and consent changes do renew it', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, seats } = await startedTable(env, 3);
    const m = current(env, roomId);
    const ws = await open(env, roomId, seats[0]!);
    await open(env, roomId, seats[1]!);
    at(1000);
    await m.room.webSocketMessage(ws as never, '{');
    await message(m, ws, { type: 'concede', seat: 1 });
    await message(m, ws, { type: 'decide', seat: 0, decisionId: -1, choice: { kind: 'pass' } });
    await message(m, ws, { type: 'restartRespond', id: -1, accept: true });
    expect(metaOf(m).lastActiveAt).toBe(origin);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 2, takeover: true });
    expect(metaOf(m).lastActiveAt).toBe(origin);
    await message(m, ws, { type: 'options', policy: { fullControl: true } });
    expect(metaOf(m).lastActiveAt).toBe(origin + 1000);
    at(2000);
    await message(m, ws, { type: 'options', policy: { fullControl: true } });
    expect(metaOf(m).lastActiveAt).toBe(origin + 1000);
    await message(m, ws, { type: 'restart' });
    expect(metaOf(m).lastActiveAt).toBe(origin + 2000);
    at(3000);
    await message(m, ws, { type: 'concede', seat: 0 });
    expect(metaOf(m).lastActiveAt).toBe(origin + 3000);
  });

  it('retains the finished-game deadline across reads, reconnect and hibernation, then closes at 30 minutes', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, seats } = await startedTable(env, 2);
    let m = current(env, roomId);
    let ws = await open(env, roomId, seats[0]!);
    at(1000);
    await message(m, ws, { type: 'concede', seat: 0 });
    const end = origin + 1000;
    expect(metaOf(m).endedAt).toBe(end);
    at(60_000);
    await leave(m, ws);
    ws = await open(env, roomId, seats[0]!);
    await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`);
    m = await wake(env, roomId);
    expect(metaOf(m).endedAt).toBe(end);
    expect(await m.state.storage.getAlarm()).toBe(end + GAME_OVER_MS);
    at(1000 + GAME_OVER_MS - 1);
    await m.room.alarm();
    expect(m.state.data.has('meta')).toBe(true);
    at(1000 + GAME_OVER_MS);
    await m.room.alarm();
    expect(ws.closed).toEqual({ code: 1001, reason: 'room expired' });
    expect(m.state.data.size).toBe(0);
  });

  it.each(['next', 'restart'] as const)('%s clears the old post-game deadline and begins a new cycle', async (op) => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const m = current(env, roomId);
    const ws = await open(env, roomId, seats[0]!);
    at(1000);
    await message(m, ws, { type: 'concede', seat: 0 });
    at(2000);
    if (op === 'next') await post(env, `/rooms/${roomId}/next`, { seat: 0, token: seats[0]!.token });
    else await message(m, ws, { type: 'restart' });
    expect(metaOf(m)).toMatchObject({ phase: op === 'next' ? 'lobby' : 'playing', endedAt: null, lastActiveAt: origin + 2000 });
    expect(await m.state.storage.getAlarm()).not.toBe(origin + 1000 + GAME_OVER_MS);
  });

  it('migrates old empty rooms once without changing activity, and preserves absence across later wakes', async () => {
    const env = memoryEnv();
    const { roomId, m } = await lobby(env);
    const old = metaOf(m);
    delete old.lifetimeVersion;
    delete old.emptySince;
    delete old.endedAt;
    at(60_000);
    const first = await wake(env, roomId);
    expect(metaOf(first)).toMatchObject({ lifetimeVersion: 1, lastActiveAt: origin, emptySince: origin + 60_000, endedAt: null });
    at(120_000);
    const second = await wake(env, roomId);
    expect(metaOf(second).emptySince).toBe(origin + 60_000);
    expect(await second.state.storage.getAlarm()).toBe(origin + 60_000 + LOBBY_EMPTY_MS);
  });

  it('recovers the finished time from a legacy snapshot instead of granting another post-game window', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const m = current(env, roomId);
    const ws = await open(env, roomId, seats[0]!);
    at(1000);
    await message(m, ws, { type: 'concede', seat: 0 });
    const old = metaOf(m);
    delete old.lifetimeVersion;
    delete old.emptySince;
    delete old.endedAt;
    at(60_000);
    const restored = await wake(env, roomId);
    expect(metaOf(restored)).toMatchObject({ lastActiveAt: origin + 1000, endedAt: origin + 1000, emptySince: null });
    expect(await restored.state.storage.getAlarm()).toBe(origin + 1000 + GAME_OVER_MS);
  });

  it('starts game absence only after the final human leaves and preserves it through alarms, errors and hibernation', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    let m = current(env, roomId);
    const ws0 = await open(env, roomId, seats[0]!);
    const ws1 = await open(env, roomId, seats[1]!);
    at(1000);
    await leave(m, ws0);
    expect(metaOf(m).emptySince).toBeNull();
    at(2000);
    await m.room.webSocketError(ws1 as never, new Error('network'));
    m.state.sockets.splice(m.state.sockets.indexOf(ws1), 1);
    expect(metaOf(m)).toMatchObject({ emptySince: origin + 2000, lastActiveAt: origin });
    at(3000);
    // The platform may report close after error; that must be idempotent.
    await m.room.webSocketClose(ws1 as never, 1011, '', false);
    await m.room.alarm();
    m = await wake(env, roomId);
    expect(metaOf(m).emptySince).toBe(origin + 2000);
    expect(await m.state.storage.getAlarm()).toBe(origin + 2000 + GAME_EMPTY_MS);
    at(2000 + GAME_EMPTY_MS);
    expect((await call(env, `/rooms/${roomId}?seat=0&token=${seats[0]!.token}`, { headers: { Upgrade: 'websocket' } })).status).toBe(101);
    expect(lastServer!.closed).toEqual({ code: 1001, reason: 'room expired' });
    expect(m.state.data.size).toBe(0);
  });

  it.each(['playing', 'lobby'] as const)('a %s seat that comes back after the room expired is closed as expired, not refused', async (phase) => {
    const env = memoryEnv();
    const table = phase === 'playing' ? await startedTable(env, 2) : null;
    const created = table ?? (await lobby(env));
    const { roomId, lobbyToken } = created;
    const seat = table ? table.seats[0]! : await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json() as Seated;
    const m = current(env, roomId);
    const ws = await open(env, roomId, seat);
    at(1000);
    await leave(m, ws);
    // everyone was away when it expired, so no socket heard the 1001
    at(1000 + LOBBY_GRACE_MS + GAME_EMPTY_MS);
    await m.room.alarm();
    expect(m.state.data.size).toBe(0);
    lastServer = null;
    // a refused upgrade reaches a browser only as 1006, which the table retries
    const back = await call(env, `/rooms/${roomId}?seat=${seat.seat}&token=${seat.token}`, { headers: { Upgrade: 'websocket' } });
    expect(back.status).toBe(101);
    expect(lastServer!.closed).toEqual({ code: 1001, reason: 'room expired' });
    // told and dropped: nothing kept, nothing revived, HTTP still 404
    expect(m.state.sockets).toHaveLength(0);
    expect(m.state.data.size).toBe(0);
    expect(await m.state.storage.getAlarm()).toBeNull();
    expect((await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).status).toBe(404);
  });

  it('after the game ends, an empty table still closes on the post-game deadline, and a pending restart does not extend it', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const m = current(env, roomId);
    const ws0 = await open(env, roomId, seats[0]!);
    const ws1 = await open(env, roomId, seats[1]!);
    at(1000);
    await message(m, ws0, { type: 'concede', seat: 0 });
    at(2000);
    // The eliminated author still needs the living opponent's consent.
    await message(m, ws0, { type: 'restart' });
    expect(hostOf(m).snapshot()?.restartRequest).toBeDefined();
    expect(metaOf(m).endedAt).toBe(origin + 1000);
    const request = hostOf(m).snapshot()!.restartRequest!;
    await message(m, ws1, { type: 'restartRespond', id: request.id, accept: false });
    at(3000);
    await leave(m, ws0);
    await leave(m, ws1);
    // the post-game half hour is shorter than the hour an empty game gets
    expect(await m.state.storage.getAlarm()).toBe(origin + 1000 + GAME_OVER_MS);
    at(1000 + GAME_OVER_MS - 1);
    await m.room.alarm();
    expect(m.state.data.has('meta')).toBe(true);
    at(1000 + GAME_OVER_MS);
    await m.room.alarm();
    expect(m.state.data.size).toBe(0);
  });

  it('keeps a running game through a 59-minute break with nobody connected', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    let m = current(env, roomId);
    const ws0 = await open(env, roomId, seats[0]!);
    const ws1 = await open(env, roomId, seats[1]!);
    at(1000);
    await leave(m, ws0);
    await leave(m, ws1);
    expect(GAME_EMPTY_MS).toBe(60 * 60_000);
    at(1000 + 59 * 60_000);
    m = await wake(env, roomId);
    await m.room.alarm();
    const back = await open(env, roomId, seats[0]!);
    expect(back.closed).toBeNull();
    expect(metaOf(current(env, roomId))).toMatchObject({ phase: 'playing', emptySince: null });
  });

  it('a write that fails takes the table back to what storage holds, and tells every seat', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const m = current(env, roomId);
    const ws0 = await open(env, roomId, seats[0]!);
    const ws1 = await open(env, roomId, seats[1]!);
    const saved = structuredClone(m.state.data.get('host'));
    // the snapshot grew past what one value may hold; small writes still go through
    const put = m.state.storage.put;
    m.state.storage.put = async (key, value) => {
      if (typeof key !== 'string' && 'host' in key) throw new Error('SQLITE_TOOBIG');
      return put(key, value);
    };
    at(1000);
    await expect(message(m, ws0, { type: 'concede', seat: 0 })).rejects.toThrow('SQLITE_TOOBIG');
    expect(ws0.closed).toEqual({ code: 1011, reason: 'save failed' });
    expect(ws1.closed).toEqual({ code: 1011, reason: 'save failed' });
    // not playing on from memory: the table is the stored one again
    expect(m.state.data.get('host')).toEqual(saved);
    expect(hostOf(m).getState()!.over).toBeFalsy();
    m.state.sockets.splice(0);
    m.state.storage.put = put;
    const back = await open(env, roomId, seats[0]!);
    expect(back.closed).toBeNull();
    expect(hostOf(current(env, roomId)).getState()!.over).toBeFalsy();
  });

  it('a room whose snapshot does not load is kept for a fix and answers unavailable meanwhile', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, seats } = await startedTable(env, 2);
    const good = structuredClone(current(env, roomId).state.data.get('host')) as Record<string, unknown>;
    const broken = { ...good, state: null };
    current(env, roomId).state.data.set('host', broken);
    at(1000);
    const m = await wake(env, roomId);
    lastServer = null;
    const ws = await call(env, `/rooms/${roomId}?seat=0&token=${seats[0]!.token}`, { headers: { Upgrade: 'websocket' } });
    expect(ws.status).toBe(101);
    expect(lastServer!.closed).toEqual({ code: 1011, reason: 'room unavailable' });
    expect((await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).status).toBe(503);
    expect((await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: seats[0]!.token })).status).toBe(503);
    await m.room.alarm();
    expect(m.state.data.get('host')).toEqual(broken);
    // a deploy that can read it again finds the table where it was
    m.state.data.set('host', good);
    at(2000);
    await wake(env, roomId);
    const back = await open(env, roomId, seats[0]!);
    expect(back.closed).toBeNull();
    // and while it cannot, not even a deadline long past deletes it
    current(env, roomId).state.data.set('host', broken);
    at(ROOM_TTL_MS * 2);
    const late = await wake(env, roomId);
    await late.room.alarm();
    expect(late.state.data.get('host')).toEqual(broken);
    expect(late.state.data.has('meta')).toBe(true);
  });

  it('handles lobby socket errors with the same grace, and does not extend it on a duplicate close', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, m } = await lobby(env);
    const seat = await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken })).json() as Seated;
    const ws = await open(env, roomId, seat);
    at(1000);
    await m.room.webSocketError(ws as never, new Error('network'));
    m.state.sockets.splice(m.state.sockets.indexOf(ws), 1);
    at(2000);
    await m.room.webSocketClose(ws as never, 1011, '', false);
    expect(metaOf(m).lobbyGrace?.['0']).toBe(origin + 1000 + LOBBY_GRACE_MS);
    expect(metaOf(m).lastActiveAt).toBe(origin);
    at(1000 + LOBBY_GRACE_MS);
    await m.room.alarm();
    expect(metaOf(m).emptySince).toBe(origin + 1000 + LOBBY_GRACE_MS);
  });

  it('supplies an unknown legacy finished time only once without changing activity or connected presence', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const m = current(env, roomId);
    const ws = await open(env, roomId, seats[0]!);
    at(1000);
    await message(m, ws, { type: 'concede', seat: 0 });
    const old = metaOf(m);
    delete old.lifetimeVersion;
    delete old.emptySince;
    delete old.endedAt;
    const snap = m.state.data.get('host') as ReturnType<Host['snapshot']>;
    delete snap!.timing;
    at(60_000);
    const first = await wake(env, roomId);
    expect(metaOf(first)).toMatchObject({ emptySince: null, endedAt: origin + 60_000, lastActiveAt: origin + 1000 });
    at(120_000);
    const second = await wake(env, roomId);
    expect(metaOf(second).endedAt).toBe(origin + 60_000);
  });
});

describe('restart consent across hibernation', () => {
  it('waits for connected players, then restarts when the last pending voter disconnects after a wake', async () => {
    const env = memoryEnv();
    const { roomId } = await startedTable(env, 3);
    const [ws0, ws1, ws2] = gameSockets(env, roomId, [0, 1, 2]);
    const first = await wake(env, roomId);
    const seed = hostOf(first).getState()!.seed;
    await first.room.webSocketMessage(ws0 as never, JSON.stringify({ type: 'restart' }));
    const req = sentOf(ws1!).find((m) => m.type === 'restartPending')!;
    expect(req).toMatchObject({ by: 0, waiting: [1, 2] });
    expect(hostOf(first).getState()!.seed).toBe(seed);
    await first.room.webSocketMessage(ws1 as never, JSON.stringify({ type: 'restartRespond', id: req.id, accept: true }));
    expect(hostOf(first).getState()!.seed).toBe(seed);

    const woken = await wake(env, roomId);
    await woken.room.webSocketClose(ws2 as never, 1001, 'gone', true);
    expect(sentOf(ws0!).filter((m) => m.type === 'restarted')).toEqual([{ type: 'restarted', by: 0 }]);
    const nextSeed = hostOf(woken).getState()!.seed;
    expect(nextSeed).not.toBe(seed);
    expect(woken.state.data.get('meta')).toMatchObject({ seed: nextSeed });
    expect(woken.state.data.get('host')).not.toHaveProperty('restartRequest');
  });
});

describe('the deal and the room seed', () => {
  const metaOf = (m: MemoryRoom) => m.state.data.get('meta') as RoomMeta;
  /** Every seat's hand and library, in order, as card ids. */
  const deal = (s: GameState) => JSON.stringify(s.zones.map((z) => [...z.hand, ...z.library].map((id) => s.objects[id]!.cardId)));
  /** The deal a seat that searched out the 32-bit room seed would rebuild offline. */
  const fromSeed = (meta: RoomMeta) =>
    createGame(roomConfig(meta.seed, meta.playerCount!, meta.botSeats, meta.deckPicks, meta.customDecks, meta.firstPlayer, meta.play, meta.names)).state;

  it('neither a started game nor a restarted one can be dealt again from the room seed', async () => {
    const env = memoryEnv();
    const { roomId } = await startedTable(env, 2);
    const [ws0, ws1] = gameSockets(env, roomId, [0, 1]);
    const m = await wake(env, roomId);
    expect(hostOf(m).getState()!.seed).toBe(metaOf(m).seed);
    expect(deal(hostOf(m).getState()!)).not.toBe(deal(fromSeed(metaOf(m))));

    await m.room.webSocketMessage(ws0 as never, JSON.stringify({ type: 'restart' }));
    const req = sentOf(ws1!).find((x) => x.type === 'restartPending')!;
    await m.room.webSocketMessage(ws1 as never, JSON.stringify({ type: 'restartRespond', id: req.id, accept: true }));
    expect(sentOf(ws0!).some((x) => x.type === 'restarted')).toBe(true);
    expect(hostOf(m).getState()!.seed).toBe(metaOf(m).seed);
    expect(deal(hostOf(m).getState()!)).not.toBe(deal(fromSeed(metaOf(m))));
  });
});

describe('rewind across hibernation', () => {
  it('a request the table has not answered yet is still accepted after the object wakes', async () => {
    const env = memoryEnv();
    const { roomId } = await startedTable(env, 2);
    const [ws0, ws1] = gameSockets(env, roomId, [0, 1]);
    let woken = await wake(env, roomId);
    const send = (ws: FakeSocket, m: unknown) => woken.room.webSocketMessage(ws as never, JSON.stringify(m));
    const state = (): GameState => hostOf(woken).getState()!;

    // the d20 and the mulligans, each seat answering its own request
    for (let guard = 0; state().turn.number === 0; guard++) {
      expect(guard).toBeLessThan(20);
      for (const [seat, ws] of [ws0!, ws1!].entries()) {
        const req = project(state(), seat as Seat).pending;
        if (!req || req.seat !== seat) continue;
        const choice = req.kind === 'mulligan' ? { kind: 'mulligan', keep: true } : { kind: req.kind };
        await send(ws, { type: 'decide', seat, decisionId: req.id, choice });
      }
    }
    const life = state().players[1]!.life;
    await send(ws0!, { type: 'manual.draw', seat: 0, player: 0, count: 1 });
    const anchors = sentOf(ws0!).filter((m) => m.anchors).at(-1)!.anchors!;
    const to = [...anchors].reverse().find((a) => a.seat === 0)!.seq;
    await send(ws1!, { type: 'manual.adjustLife', seat: 1, player: 1, delta: -5 });
    await send(ws0!, { type: 'rewindRequest', to });
    const pending = sentOf(ws1!).filter((m) => m.type === 'rewindPending').at(-1)!;

    woken = await wake(env, roomId);
    await send(ws1!, { type: 'rewindRespond', id: pending.id, accept: true });

    expect(sentOf(ws0!).filter((m) => m.type === 'rewindResolved').at(-1)).toMatchObject({ id: pending.id, outcome: 'accepted' });
    expect(sentOf(ws0!).at(-1)?.type).not.toBe('error');
    expect(state().players[1]!.life).toBe(life);
  });
});

describe('lean steps (wire=delta)', () => {
  type StepsMsg = { type: 'steps'; defsDelta?: true; viewIsLastStep?: true; view?: { defs: Record<string, unknown> }; steps: { view?: { defs: Record<string, unknown> } }[] };
  const stepsOf = (ws: FakeSocket) => ws.sent.filter((m): m is StepsMsg => (m as { type?: string }).type === 'steps');
  const defsIn = (m: StepsMsg) => [...m.steps.flatMap((s) => Object.keys(s.view?.defs ?? {})), ...Object.keys(m.view?.defs ?? {})];
  beforeEach(() => {
    // only the upgrade envelope is faked, as in the room lifecycle tests
    const NativeResponse = Response;
    vi.stubGlobal('Response', class extends NativeResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init?.status === 101 ? { ...init, status: 200 } : init);
        if (init?.status === 101) Object.defineProperty(this, 'status', { value: 101 });
      }
    });
    vi.stubGlobal('WebSocketPair', class {
      0 = new FakeSocket();
      1 = new FakeSocket();
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a socket that asks for it keeps the flag through hibernation, and gets no definition of the board it shows', async () => {
    const env = memoryEnv();
    const { roomId, seats } = await startedTable(env, 2);
    const res = await call(env, `/rooms/${roomId}?seat=0&token=${seats[0]!.token}&wire=delta`, { headers: { Upgrade: 'websocket' } });
    expect(res.status).toBe(101);
    const ws0 = roomsOf.get(env)!.get(roomId)!.state.sockets.at(-1)!;
    expect(ws0.deserializeAttachment()).toEqual({ kind: 'game', seat: 0, delta: true });
    const [ws1] = gameSockets(env, roomId, [1]);
    let woken = await wake(env, roomId);
    const send = (ws: FakeSocket, m: unknown) => woken.room.webSocketMessage(ws as never, JSON.stringify(m));
    const state = (): GameState => hostOf(woken).getState()!;
    for (let guard = 0; state().turn.number === 0; guard++) {
      expect(guard).toBeLessThan(20);
      for (const [seat, ws] of [ws0, ws1!].entries()) {
        const req = project(state(), seat as Seat).pending;
        if (!req || req.seat !== seat) continue;
        const choice = req.kind === 'mulligan' ? { kind: 'mulligan', keep: true } : { kind: req.kind };
        await send(ws, { type: 'decide', seat, decisionId: req.id, choice });
      }
    }

    // the object hibernates between two gestures: the sockets stay, the encoders go
    woken = await wake(env, roomId);
    const shown = Object.keys(project(state(), 0).defs);
    expect(shown.length).toBeGreaterThan(0);
    ws0.sent = [];
    ws1!.sent = [];
    await send(ws1!, { type: 'manual.adjustLife', seat: 1, player: 1, delta: -1 });

    const lean = stepsOf(ws0).at(-1)!;
    expect(lean.defsDelta).toBe(true);
    expect(defsIn(lean).filter((id) => shown.includes(id))).toEqual([]);
    // a tab from before this build asked for nothing and still gets every view whole
    const full = stepsOf(ws1!).at(-1)!;
    expect(full.defsDelta).toBeUndefined();
    expect(Object.keys(full.view!.defs).length).toBeGreaterThan(0);
  });
});

describe('"Pronto" in the waiting room', () => {
  type Lobby = { phase: string; ready: Record<string, true>; botCount: number | null; seatMap: Record<string, number> | null };
  const lobbyOf = async (env: Env, roomId: string, lobbyToken: string) => (await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json()) as Lobby;
  const claim = (env: Env, roomId: string, body: Record<string, unknown>) => rawPost(env, `/rooms/${roomId}/claim`, body);
  const open = async (env: Env, play?: string) =>
    (await (await rawPost(env, '/rooms', play ? { play } : {})).json()) as { roomId: string; lobbyToken: string };

  it('starts on the last "Pronto", not before; the last claim answers with its game seat', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await open(env, 'table');
    const ana = (await (await claim(env, roomId, { lobbyToken, seat: 1, deckIndex: 0 })).json()) as Seated;
    const jean = (await (await claim(env, roomId, { lobbyToken, seat: 3, deckIndex: 1 })).json()) as Seated;
    await claim(env, roomId, { lobbyToken, token: ana.token, ready: true });
    expect(await lobbyOf(env, roomId, lobbyToken)).toMatchObject({ phase: 'lobby', ready: { '1': true } });
    // an older client still pressing "Começar" waits for Jean too
    const early = await rawPost(env, `/rooms/${roomId}/start`, { lobbyToken });
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: 'need-ready' });

    const last = await claim(env, roomId, { lobbyToken, token: jean.token, ready: true });
    expect(last.status).toBe(200);
    expect(await last.json()).toMatchObject({ seat: 1, token: jean.token, phase: 'playing' });
    expect(await lobbyOf(env, roomId, lobbyToken)).toMatchObject({ phase: 'playing', ready: {}, seatMap: { '1': 0, '3': 1 } });
  });

  it('a seat without a deck cannot say it, and taking it back stops the start', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await open(env, 'table');
    const ana = (await (await claim(env, roomId, { lobbyToken })).json()) as Seated;
    const jean = (await (await claim(env, roomId, { lobbyToken, deckIndex: 1 })).json()) as Seated;
    await claim(env, roomId, { lobbyToken, token: ana.token, ready: true });
    expect((await lobbyOf(env, roomId, lobbyToken)).ready).toEqual({});
    await claim(env, roomId, { lobbyToken, token: ana.token, deckIndex: 0, ready: true });
    await claim(env, roomId, { lobbyToken, token: ana.token, ready: false });
    await claim(env, roomId, { lobbyToken, token: jean.token, ready: true });
    expect(await lobbyOf(env, roomId, lobbyToken)).toMatchObject({ phase: 'lobby', ready: { [String(jean.seat)]: true } });
  });

  it('new rules ask everyone again; a new deck asks only its own seat', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await open(env, 'table');
    const ana = (await (await claim(env, roomId, { lobbyToken, deckIndex: 0, ready: true })).json()) as Seated;
    const jean = (await (await claim(env, roomId, { lobbyToken })).json()) as Seated;
    await claim(env, roomId, { lobbyToken, token: jean.token, deckIndex: 1 });
    expect((await lobbyOf(env, roomId, lobbyToken)).ready).toEqual({ [String(ana.seat)]: true });
    // a nickname is not a rule
    await claim(env, roomId, { lobbyToken, token: jean.token, nickname: 'Jean' });
    expect((await lobbyOf(env, roomId, lobbyToken)).ready).toEqual({ [String(ana.seat)]: true });
    await claim(env, roomId, { lobbyToken, token: jean.token, firstPlayer: 'd20' });
    expect((await lobbyOf(env, roomId, lobbyToken)).ready).toEqual({});

    await claim(env, roomId, { lobbyToken, token: ana.token, ready: true });
    await claim(env, roomId, { lobbyToken, token: ana.token, deckIndex: 2 });
    expect((await lobbyOf(env, roomId, lobbyToken)).ready).toEqual({});
  });

  it("the bot count is the room's: one person and a bot start on that one 'Pronto'", async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await open(env);
    expect((await claim(env, roomId, { lobbyToken, botCount: 9 })).status).toBe(400);
    const ana = (await (await claim(env, roomId, { lobbyToken, deckIndex: 0, botCount: 1 })).json()) as Seated;
    expect((await lobbyOf(env, roomId, lobbyToken)).botCount).toBe(1);
    const res = await claim(env, roomId, { lobbyToken, token: ana.token, ready: true });
    expect(await res.json()).toMatchObject({ phase: 'playing' });
    expect(hostOf(roomsOf.get(env)!.get(roomId)!).getState()!.players).toHaveLength(2);
  });

  it('one person at a hand-played table stays ready and waits for a second', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = await open(env, 'table');
    const ana = (await (await claim(env, roomId, { lobbyToken, deckIndex: 0 })).json()) as Seated;
    const res = await claim(env, roomId, { lobbyToken, token: ana.token, ready: true });
    expect(await res.json()).toMatchObject({ phase: 'lobby' });
    expect(await lobbyOf(env, roomId, lobbyToken)).toMatchObject({ phase: 'lobby', ready: { [String(ana.seat)]: true } });
  });
});

describe('nicknames and the shared rules', () => {
  type Lobby = { names: Record<string, string>; play: string; firstPlayer: string | null; game: { seat: number; name: string }[] | null };
  const lobbyOf = async (env: Env, roomId: string, lobbyToken: string) => (await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json()) as Lobby;

  it('the creator opens the room with its rules, and any seated claim changes them for everyone', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', { play: 'table', firstPlayer: 'd20', seed: 7 })).json()) as { roomId: string; lobbyToken: string };
    expect(await lobbyOf(env, roomId, lobbyToken)).toMatchObject({ play: 'table', firstPlayer: 'd20' });

    const a = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, deckIndex: 0 })).json()) as Seated;
    const refused = await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: a.token, play: 'chaos' });
    expect(refused.status).toBe(400);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: a.token, play: 'scripted', firstPlayer: 'random' });
    expect(await lobbyOf(env, roomId, lobbyToken)).toMatchObject({ play: 'scripted', firstPlayer: 'random' });
  });

  it('the nickname from the claim is the player name at the table, game-seat keyed after the start', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', { play: 'table' })).json()) as { roomId: string; lobbyToken: string };
    // lobby seat 1 and 3: the table packs them into game seats 0 and 1
    const jean = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 1, deckIndex: 0, nickname: '  Jean ' })).json()) as Seated;
    const other = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 3, deckIndex: 1, nickname: 'Ana' })).json()) as Seated;
    expect((await lobbyOf(env, roomId, lobbyToken)).names).toEqual({ '1': 'Jean', '3': 'Ana' });
    // an empty nickname goes back to the deck's name
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: other.token, nickname: '' });
    expect((await lobbyOf(env, roomId, lobbyToken)).names).toEqual({ '1': 'Jean' });

    // the room's rule starts the hand-played table, though the body does not name it
    const start = await post(env, `/rooms/${roomId}/start`, { lobbyToken });
    expect(start.status).toBe(200);
    const host = hostOf(roomsOf.get(env)!.get(roomId)!);
    expect(host.getState()!.play).toBe('table');
    expect(host.getState()!.players.map((p) => p.name)).toEqual(['Jean', bundleCatalog()[1]!.name]);
    const lobby = await lobbyOf(env, roomId, lobbyToken);
    expect(lobby.names).toEqual({ '0': 'Jean' });
    expect(lobby.game?.[0]?.name).toBe('Jean');
    expect(jean.seat).toBe(1);
  });
});

describe('POST /rooms/:id/next', () => {
  type Lobby = {
    phase: string;
    names: Record<string, string>;
    deckPicks: Record<string, number>;
    occupancy: { seat: number; occupied: boolean }[];
    play: string;
    seatMap: unknown;
  };
  const lobbyOf = async (env: Env, roomId: string, lobbyToken: string) => (await (await call(env, `/rooms/${roomId}?lobby=${lobbyToken}`)).json()) as Lobby;

  /** Jean, Beto and Ana on lobby seats 1, 2 and 3 — game seats 0, 1 and 2. */
  async function threeAtTheTable(env: Env) {
    const { roomId, lobbyToken } = (await (await post(env, '/rooms', { play: 'table' })).json()) as { roomId: string; lobbyToken: string };
    const jean = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 1, deckIndex: 0, nickname: 'Jean' })).json()) as Seated;
    const beto = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 2, deckIndex: 1, nickname: 'Beto' })).json()) as Seated;
    const ana = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, seat: 3, deckIndex: 2, nickname: 'Ana' })).json()) as Seated;
    expect((await post(env, `/rooms/${roomId}/start`, { lobbyToken })).status).toBe(200);
    const sockets = gameSockets(env, roomId, [0, 1, 2]);
    return { roomId, lobbyToken, jean, beto, ana, sockets };
  }
  const next = (env: Env, roomId: string, seat: number, token: string) => post(env, `/rooms/${roomId}/next`, { seat, token });
  const concede = (env: Env, roomId: string, ws: FakeSocket, seat: number) =>
    roomsOf.get(env)!.get(roomId)!.room.webSocketMessage(ws as never, JSON.stringify({ type: 'concede', seat }));

  it('waits for the game to end, and answers only a seat token of the game', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, jean } = await threeAtTheTable(env);
    expect((await next(env, roomId, 0, lobbyToken)).status).toBe(403);
    expect((await next(env, roomId, 1, jean.token)).status).toBe(403);
    const early = await next(env, roomId, 0, jean.token);
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: 'not-over' });
  });

  it('takes the finished game back to the waiting room: who is still there keeps seat, deck and nickname; a seat away is free', async () => {
    const env = memoryEnv();
    const { roomId, lobbyToken, jean, beto, ana, sockets } = await threeAtTheTable(env);
    const [ws0, ws1, ws2] = sockets;
    await concede(env, roomId, ws1!, 1);
    await concede(env, roomId, ws2!, 2);
    expect(hostOf(roomsOf.get(env)!.get(roomId)!).getState()!.over).toEqual({ winner: 0 });
    // Beto closed the tab; Ana lost but is still looking at the board
    const { state } = roomsOf.get(env)!.get(roomId)!;
    state.sockets.splice(state.sockets.indexOf(ws1!), 1);

    const res = await next(env, roomId, 2, ana.token);
    expect(res.status).toBe(200);
    for (const ws of [ws0!, ws2!]) {
      expect(ws.sent.at(-1)).toEqual({ type: 'nextGame', by: 2, roomId, lobbyToken });
      expect(ws.closed).toEqual({ code: 4410, reason: 'next game' });
    }

    const lobby = await lobbyOf(env, roomId, lobbyToken);
    expect(lobby).toMatchObject({ phase: 'lobby', play: 'table', seatMap: null, names: { '1': 'Jean', '3': 'Ana' }, deckPicks: { '1': 0, '3': 2 } });
    expect(lobby.occupancy.filter((o) => o.occupied).map((o) => o.seat)).toEqual([1, 3]);
    // the second click arrives after the first: nothing left to do
    expect(await (await next(env, roomId, 0, jean.token)).json()).toEqual({ error: 'not-playing' });

    // the waiting room re-seats Jean by the token it kept; Beto's old one sits on a free seat, not his
    const again = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: jean.token })).json()) as Seated & { phase: string };
    expect(again).toMatchObject({ seat: 1, token: jean.token, phase: 'lobby' });
    const late = (await (await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: beto.token })).json()) as Seated;
    expect(late.seat).toBe(0);
    expect(late.token).not.toBe(beto.token);

    // the object wakes as a waiting room, and the next start is a new game with the kept decks and names
    await wake(env, roomId);
    await post(env, `/rooms/${roomId}/claim`, { lobbyToken, token: late.token, deckIndex: 3, nickname: 'Beto' });
    expect((await post(env, `/rooms/${roomId}/start`, { lobbyToken })).status).toBe(200);
    const game = hostOf(roomsOf.get(env)!.get(roomId)!).getState()!;
    expect(game.over).toBeNull();
    expect(game.players.map((p) => p.name)).toEqual(['Beto', 'Jean', 'Ana']);
  });
});
