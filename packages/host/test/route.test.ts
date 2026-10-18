/**
 * routeSeatMessage is the one place that parses a seat's raw WebSocket text
 * and dispatches it to Host — proven once here instead of once per transport
 * (room.ts's Durable Object, and apps/desktop's in-memory test transport).
 * This is the coverage hostServer.test.ts used to carry before LAN was
 * removed (I0, ADR-056).
 */
import { describe, expect, it } from 'vitest';
import { fixtures, type GameConfig, type PlayerController, type Seat } from '@mtg-runner/engine';
import { Host, routeSeatMessage, type FromWorker, type SeatRouteHooks } from '@mtg-runner/host';

function config(seed: number): GameConfig {
  return {
    seed,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
    ],
  };
}

function stubBot(seat: Seat): PlayerController {
  return { decide: async () => ({ kind: 'pass' }) } as PlayerController;
}

function hooks(overrides: Partial<SeatRouteHooks> = {}): { replies: FromWorker[] } & SeatRouteHooks {
  const replies: FromWorker[] = [];
  return {
    replies,
    makeBot: stubBot,
    reply: (m) => replies.push(m),
    ...overrides,
  };
}

describe('routeSeatMessage', () => {
  it('replies with an error and does not touch the game on invalid JSON', async () => {
    const host = new Host();
    await host.create(config(1));
    const before = host.getState();
    const h = hooks();

    await routeSeatMessage(host, 0 as Seat, 'not json', h);

    expect(h.replies).toEqual([{ type: 'error', message: 'invalid JSON' }]);
    expect(host.getState()).toBe(before);
  });

  it('rejects an action whose seat does not match the connection', async () => {
    const host = new Host();
    await host.create(config(2));
    const pending = host.getState()!.pending!;
    const h = hooks();

    // seat 1's connection tries to act as seat 0
    await routeSeatMessage(
      host,
      1 as Seat,
      JSON.stringify({ type: 'decide', seat: 0, decisionId: pending.id, choice: { kind: 'mulligan', keep: true } }),
      h,
    );

    expect(h.replies).toEqual([{ type: 'error', message: 'not your seat' }]);
  });

  it('submits an action whose seat matches the connection', async () => {
    const sink: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sink.push(m));
    host.connect(1 as Seat, () => {});
    await host.create(config(3));
    const pending = host.getState()!.pending!;
    sink.length = 0;

    await routeSeatMessage(
      host,
      0 as Seat,
      JSON.stringify({ type: 'decide', seat: 0, decisionId: pending.id, choice: { kind: 'mulligan', keep: true } }),
      hooks(),
    );

    expect(sink.some((m) => m.type === 'steps')).toBe(true);
  });

  it('installs a bot for awayAct("bot") and calls onBotInstalled with the TARGET seat', async () => {
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.connect(1 as Seat, () => {});
    await host.create(config(4));
    host.disconnect(1 as Seat); // seat 1 "went away" — only then may seat 0 unstick it
    const installed: Seat[] = [];

    await routeSeatMessage(
      host,
      0 as Seat,
      JSON.stringify({ type: 'awayAct', seat: 1, op: 'bot' }),
      hooks({ onBotInstalled: (seat) => installed.push(seat) }),
    );

    expect(host.hasBot(1 as Seat)).toBe(true);
    expect(installed).toEqual([1]);
  });

  it('passes rewind/restart through with the CONNECTION seat, never the payload', async () => {
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.connect(1 as Seat, () => {});
    await host.create(config(5));
    const firstSeed = host.getState()!.seed;

    // restart carries no seat in the payload — routeSeatMessage supplies the connection's
    await routeSeatMessage(host, 0 as Seat, JSON.stringify({ type: 'restart' }), hooks());
    expect(host.getState()!.seed).toBe(firstSeed);
    await routeSeatMessage(host, 0 as Seat, JSON.stringify({ type: 'restartRespond', id: 0, accept: true, seat: 1 }), hooks());
    expect(host.getState()!.seed).toBe(firstSeed);
    await routeSeatMessage(host, 1 as Seat, JSON.stringify({ type: 'restartRespond', id: 0, accept: true, seat: 0 }), hooks());
    expect(host.getState()!.seed).not.toBe(firstSeed);
  });

  it('restart uses hooks.restartConfig when provided, Host.lastConfig otherwise', async () => {
    const host = new Host();
    host.connect(0 as Seat, () => {});
    await host.create(config(6));

    await routeSeatMessage(host, 0 as Seat, JSON.stringify({ type: 'restart' }), hooks({ restartConfig: () => config(99) }));
    expect(host.getState()!.seed).toBe(99);
  });
});
