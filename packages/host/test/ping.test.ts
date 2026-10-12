/**
 * Ping: a seat points something out and every connected seat hears it. Never
 * touches the game — no state change, no history anchor, nothing to persist.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, type GameConfig, type PlayerController, type Seat } from '@mtg-runner/engine';
import { Host, isPing, PING_THROTTLE_MS, routeSeatMessage, type FromWorker } from '@mtg-runner/host';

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

async function table() {
  const host = new Host();
  const got: Record<number, FromWorker[]> = { 0: [], 1: [] };
  host.connect(0 as Seat, (m) => got[0]!.push(m));
  host.connect(1 as Seat, (m) => got[1]!.push(m));
  await host.create(config(7));
  got[0]!.length = 0;
  got[1]!.length = 0;
  const pinged = (seat: number) => got[seat]!.filter((m) => m.type === 'pinged');
  return { host, pinged };
}

const stubBot = (() => ({ decide: async () => ({ kind: 'pass' }) })) as unknown as (seat: Seat) => PlayerController;

describe('ping', () => {
  it('reaches every seat, the pinger included, with the connection as `by`', async () => {
    const { host, pinged } = await table();
    expect(host.ping(1 as Seat, { kind: 'player', seat: 0 as Seat }, 1_000)).toBe(true);
    for (const seat of [0, 1]) {
      expect(pinged(seat)).toEqual([{ type: 'pinged', by: 1, target: { kind: 'player', seat: 0 }, at: 1_000 }]);
    }
  });

  it('drops a seat pinging faster than the throttle, but not another seat', async () => {
    const { host, pinged } = await table();
    expect(host.ping(0 as Seat, { kind: 'zone', seat: 0 as Seat, zone: 'graveyard' }, 1_000)).toBe(true);
    expect(host.ping(0 as Seat, { kind: 'zone', seat: 0 as Seat, zone: 'exile' }, 1_000 + PING_THROTTLE_MS - 1)).toBe(false);
    expect(host.ping(1 as Seat, { kind: 'zone', seat: 0 as Seat, zone: 'exile' }, 1_001)).toBe(true);
    expect(host.ping(0 as Seat, { kind: 'zone', seat: 0 as Seat, zone: 'exile' }, 1_000 + PING_THROTTLE_MS)).toBe(true);
    expect(pinged(1)).toHaveLength(3);
  });

  it('ignores a seat with no connection, a seat past the table and a table with no game', async () => {
    const { host, pinged } = await table();
    expect(host.ping(3 as Seat, { kind: 'player', seat: 0 as Seat })).toBe(false);
    expect(host.ping(0 as Seat, { kind: 'player', seat: 2 as Seat })).toBe(false);
    expect(pinged(0)).toEqual([]);
    const empty = new Host();
    empty.connect(0 as Seat, () => {});
    expect(empty.ping(0 as Seat, { kind: 'player', seat: 0 as Seat })).toBe(false);
  });

  it('goes through routeSeatMessage as the connection, without touching the game', async () => {
    const { host, pinged } = await table();
    const before = host.getState();
    const snap = JSON.stringify(host.snapshot());
    const replies: FromWorker[] = [];
    const mutated = await routeSeatMessage(host, 1 as Seat, JSON.stringify({ type: 'ping', target: { kind: 'object', objectId: 3 }, seat: 0 }), {
      makeBot: stubBot,
      reply: (m) => replies.push(m),
    });
    expect(mutated).toBe(false);
    expect(replies).toEqual([]);
    expect(pinged(0)).toMatchObject([{ by: 1, target: { kind: 'object', objectId: 3 } }]);
    expect(host.getState()).toBe(before);
    expect(JSON.stringify(host.snapshot())).toBe(snap);
  });

  it('accepts only well-formed targets', () => {
    expect(isPing({ type: 'ping', target: { kind: 'object', objectId: 4, owner: { seat: 1, zone: 'hand' } } })).toBe(true);
    expect(isPing({ type: 'ping', target: { kind: 'zone', seat: 0, zone: 'battlefield' } })).toBe(false);
    expect(isPing({ type: 'ping', target: { kind: 'object', objectId: -1 } })).toBe(false);
    expect(isPing({ type: 'ping', target: { kind: 'object', objectId: 2, owner: { seat: 0, zone: 'stack' } } })).toBe(false);
    expect(isPing({ type: 'ping', target: { kind: 'player', seat: 1.5 } })).toBe(false);
    expect(isPing({ type: 'ping' })).toBe(false);
  });
});
