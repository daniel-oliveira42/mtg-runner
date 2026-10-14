/**
 * The Worker's room routes end to end, with the Room Durable Object and the
 * rate limiter held in memory: what a client gets back when it opens a room,
 * claims a seat and asks for art.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import worker, { Room } from '../src/index';
import type { Env } from '../src/room';

/** A Durable Object id: the room id is its string form. */
const objectId = (name: string) => ({ toString: () => name, equals: (o: { toString(): string }) => o.toString() === name, name });

function memoryState(name: string) {
  const data = new Map<string, unknown>();
  let ready: Promise<unknown> = Promise.resolve();
  const state = {
    id: objectId(name),
    storage: {
      get: async (key: string) => structuredClone(data.get(key)),
      put: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
      deleteAll: async () => data.clear(),
      setAlarm: async () => {},
      getAlarm: async () => null,
      deleteAlarm: async () => {},
    },
    getWebSockets: () => [],
    acceptWebSocket: () => {},
    setWebSocketAutoResponse: () => {},
    blockConcurrencyWhile: (fn: () => Promise<unknown>) => (ready = fn()),
    ready: () => ready,
  };
  return state;
}

function memoryEnv(): Env {
  const rooms = new Map<string, { room: Room; ready: () => Promise<unknown> }>();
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
          rooms.set(name, { room: new Room(state as never, env), ready: state.ready });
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
  return env;
}

const call = (env: Env, path: string, init?: RequestInit) => worker.fetch(new Request(`https://edge.example${path}`, init), env);
const post = (env: Env, path: string, body: unknown) =>
  call(env, path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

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
    expect(await bySeat.json()).toEqual({ art: {}, artBack: {}, printArt: {}, printArtBack: {} });
    const wrongSeat = await call(env, `/rooms/${roomId}/art?seat=${(seat.seat + 1) % 4}&token=${seat.token}`);
    expect(wrongSeat.status).toBe(403);
  });
});
