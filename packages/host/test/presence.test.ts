/**
 * Presence through the real Host: who is away and since when, a seat that
 * never connects not hanging the pregame, and the same answer after a
 * hibernation, where the room rebuilds its sinks from the sockets the
 * platform kept before the closing one is let go.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtures, type GameConfig, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host, NEVER_JOINED_AWAY_MS, type FromWorker } from '@mtg-runner/host';

const T0 = 1_000_000;

function config(): GameConfig {
  return {
    seed: 1,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
      { name: 'C', deck: fixtures.RED_AGGRO },
    ],
    startingPlayer: 'd20',
  };
}

type Presence = Extract<FromWorker, { type: 'presence' }>;
const lastPresence = (inbox: FromWorker[]) => inbox.filter((m): m is Presence => m.type === 'presence').at(-1);

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Host presence', () => {
  it('names each away seat with the moment it left', async () => {
    const host = new Host();
    await host.create(config());
    const a: FromWorker[] = [];
    host.connect(0, (m) => a.push(m));
    host.connect(1, () => {});
    host.connect(2, () => {});
    vi.setSystemTime(T0 + 5_000);
    host.disconnect(1);
    expect(lastPresence(a)).toEqual({ type: 'presence', away: [1], since: { 1: T0 + 5_000 } });

    // a later broadcast keeps the first moment, it does not restart the clock
    vi.setSystemTime(T0 + 9_000);
    host.disconnect(2);
    expect(lastPresence(a)).toEqual({ type: 'presence', away: [1, 2], since: { 1: T0 + 5_000, 2: T0 + 9_000 } });

    host.connect(1, () => {});
    expect(lastPresence(a)).toEqual({ type: 'presence', away: [2], since: { 2: T0 + 9_000 } });
  });

  it('a seat that never connects turns away after the grace, so the pregame does not hang on it', async () => {
    const host = new Host();
    await host.create(config());
    const a: FromWorker[] = [];
    host.connect(0, (m) => a.push(m));
    host.connect(1, () => {});
    expect(host.getState()!.pending).toBeTruthy();

    expect(host.presence()).toEqual([]);
    expect(host.presenceDueAt()).toBe(T0 + NEVER_JOINED_AWAY_MS);
    await host.awayAct(0, 2, 'concede');
    expect(a.at(-1)).toEqual({ type: 'error', message: 'not away' });

    vi.setSystemTime(T0 + NEVER_JOINED_AWAY_MS);
    expect(host.presenceDueAt()).toBeNull();
    host.broadcastPresence();
    // away since the game started: that is how long the table has waited for it
    expect(lastPresence(a)).toEqual({ type: 'presence', away: [2], since: { 2: T0 } });

    await host.awayAct(0, 2, 'concede');
    expect(host.getState()!.players[2]!.lost).toBe(true);
    // the end screen tells "eliminated by the table" from a concession
    const events = a.flatMap((m) => (m.type === 'steps' ? m.steps.map((x) => x.event) : []));
    expect(events).toContainEqual(expect.objectContaining({ type: 'playerLost', seat: 2, reason: 'away' }));
  });

  it('an eliminated seat cannot pass for, bot-replace nor eliminate an away seat; a live seat still can', async () => {
    const host = new Host();
    const inboxes: FromWorker[][] = [[], [], []];
    for (const seat of [0, 1, 2] as Seat[]) host.connect(seat, (m) => inboxes[seat]!.push(m));
    await host.create({ ...config(), startingPlayer: 0 });
    for (let state = host.getState()!; state.pending?.kind === 'mulligan'; state = host.getState()!) {
      await host.submit({ type: 'decide', seat: state.pending.seat, decisionId: state.pending.id, choice: { kind: 'mulligan', keep: true } });
    }
    const target = host.getState()!.pending!.seat;
    const [out, live] = ([0, 1, 2] as Seat[]).filter((s) => s !== target) as [Seat, Seat];
    await host.submit({ type: 'concede', seat: out });
    host.disconnect(target);
    const before = host.getState()!;
    expect(before.over).toBeNull();
    expect(before.players[out]!.lost).toBe(true);
    expect(before.pending).toMatchObject({ seat: target, kind: 'priority' });
    expect(host.presence().map((a) => a.seat)).toEqual([target]);

    await host.awayAct(out, target, 'pass');
    await host.awayAct(out, target, 'bot', new LinearBot(target));
    await host.awayAct(out, target, 'concede');
    expect(inboxes[out]!.filter((m) => m.type === 'error')).toEqual(
      Array(3).fill({ type: 'error', message: 'quem saiu da partida não age por quem está ausente' }),
    );
    expect(host.getState()).toBe(before);
    expect(host.hasBot(target)).toBe(false);

    await host.awayAct(live, target, 'pass');
    expect(host.getState()!.pending?.id).not.toBe(before.pending!.id);
    await host.awayAct(live, target, 'concede');
    expect(host.getState()!.players[target]!.lost).toBe(true);
    expect(inboxes[live]!.filter((m) => m.type === 'error')).toEqual([]);
  });

  it('nothing is due once every human seat has come at least once', async () => {
    const host = new Host();
    await host.create(config());
    for (const seat of [0, 1, 2] as Seat[]) host.connect(seat, () => {});
    host.disconnect(2);
    expect(host.presenceDueAt()).toBeNull();
  });

  it('after a hibernation, rebinding the open sockets and dropping the closing one tells the others', async () => {
    const before = new Host();
    await before.create(config());
    for (const seat of [0, 1, 2] as Seat[]) before.connect(seat, () => {});
    vi.setSystemTime(T0 + 3_000);
    before.disconnect(2);
    const snap = before.snapshot()!;

    // the isolate wakes for seat 1's close alone: no sinks yet
    vi.setSystemTime(T0 + 60_000);
    const host = new Host();
    host.restore(snap);
    const a: FromWorker[] = [];
    host.connect(0, (m) => a.push(m), { silent: true, rebind: true });
    host.broadcastPresence();

    // the socket already has the board: a rebind sends it nothing but presence
    expect(a.map((m) => m.type)).toEqual(['presence']);
    expect(lastPresence(a)).toEqual({ type: 'presence', away: [1, 2], since: { 1: T0 + 60_000, 2: T0 + 3_000 } });
  });
});
