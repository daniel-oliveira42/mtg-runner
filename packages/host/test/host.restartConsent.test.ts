import { describe, expect, it, vi } from 'vitest';
import { fixtures, type GameConfig, type PlayerController, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host, isRestartRespond, routeSeatMessage, type FromWorker } from '@mtg-runner/host';

function config(): GameConfig {
  return {
    seed: 42, format: 'freeform', play: 'table', defs: fixtures.ALL_FIXTURES,
    players: Array.from({ length: 4 }, (_, i) => ({ name: `P${i}`, deck: fixtures.RED_AGGRO })),
  };
}

async function table(connected: Seat[] = [0, 1, 2, 3]) {
  const host = new Host();
  const sinks: FromWorker[][] = [[], [], [], []];
  for (const seat of connected) host.connect(seat, (m) => sinks[seat]!.push(m));
  await host.create(config());
  return { host, sinks };
}

describe('online restart consent', () => {
  it('waits for every eligible human and ignores duplicate votes and competing requests', async () => {
    const { host, sinks } = await table();
    await host.requestRestart(0);
    expect(sinks[1]!.find((m) => m.type === 'restartPending')).toMatchObject({ by: 0, waiting: [1, 2, 3] });
    await host.requestRestart(1);
    await host.respondRestart(0, 0, true);
    await host.respondRestart(1, 0, true);
    await host.respondRestart(1, 0, true);
    await host.respondRestart(2, 0, true);
    expect(host.getState()!.seed).toBe(42);
    await host.respondRestart(3, 0, true);
    expect(host.getState()!.seed).toBe(43);
    for (const sink of sinks) expect(sink.filter((m) => m.type === 'restarted')).toEqual([{ type: 'restarted', by: 0 }]);
  });

  it('refuses and cancels without changing the game; old answers cannot approve a new request', async () => {
    const { host, sinks } = await table([0, 1]);
    await host.requestRestart(0);
    await host.respondRestart(1, 0, false);
    expect(sinks[0]!.at(-1)).toMatchObject({ type: 'restartResolved', outcome: 'refused', seat: 1 });
    await host.requestRestart(0);
    await host.respondRestart(1, 0, true);
    expect(host.getState()!.seed).toBe(42);
    await host.respondRestart(0, 1, false);
    expect(sinks[1]!.at(-1)).toMatchObject({ type: 'restartResolved', outcome: 'cancelled' });
    expect(host.getState()!.seed).toBe(42);
  });

  it('does not ask disconnected, never-connected, eliminated or bot seats', async () => {
    const { host, sinks } = await table([0, 1, 2]);
    await host.submit({ type: 'concede', seat: 2 });
    await host.requestRestart(0);
    expect(sinks[1]!.at(-1)).toMatchObject({ type: 'restartPending', waiting: [1] });
    await host.respondRestart(1, 0, true);
    expect(host.getState()!.seed).toBe(43);

    host.setBots(new Map([[1, new LinearBot(1)]]));
    host.disconnect(2);
    await host.requestRestart(0);
    expect(host.getState()!.seed).toBe(44);
  });

  it('removes a disconnected voter from an open request', async () => {
    const { host } = await table([0, 1, 2]);
    await host.requestRestart(0);
    await host.respondRestart(1, 0, true);
    host.disconnect(2);
    await host.refreshRestart();
    expect(host.getState()!.seed).toBe(43);
  });

  it('removes an eliminated voter from an open request', async () => {
    const { host } = await table([0, 1, 2]);
    await host.requestRestart(0);
    await host.respondRestart(1, 0, true);
    await host.submit({ type: 'concede', seat: 2 });
    expect(host.getState()!.seed).toBe(43);
  });

  it('restores the request after hibernation and shows it on reconnect', async () => {
    const { host } = await table([0, 1, 2]);
    await host.requestRestart(0);
    await host.respondRestart(1, 0, true);
    const nextConfig = vi.fn(() => ({ ...config(), seed: 99 }));
    const woke = new Host({ restartConfig: nextConfig });
    woke.restore(JSON.parse(JSON.stringify(host.snapshot())));
    const messages: FromWorker[] = [];
    for (const seat of [0, 1, 2] as Seat[]) woke.connect(seat, (m) => messages.push(m));
    expect(messages.filter((m) => m.type === 'restartPending').at(-1)).toMatchObject({ waiting: [2], accepted: [1] });
    expect(nextConfig).not.toHaveBeenCalled();
    await woke.respondRestart(2, 0, true);
    expect(nextConfig).toHaveBeenCalledOnce();
    expect(woke.getState()!.seed).toBe(99);
  });

  it('rechecks disconnected voters after a wake and uses the room config', async () => {
    const { host } = await table([0, 1]);
    await host.requestRestart(0);
    const woke = new Host({ restartConfig: () => ({ ...config(), seed: 100 }) });
    woke.restore(JSON.parse(JSON.stringify(host.snapshot())));
    woke.connect(0, () => {}, { silent: true, rebind: true });
    await woke.refreshRestart();
    expect(woke.getState()!.seed).toBe(100);
  });

  it('only generates the room seed after the final acceptance through the wire route', async () => {
    const { host } = await table([0, 1]);
    const nextConfig = vi.fn(() => ({ ...config(), seed: 99 }));
    const hooks = { makeBot: () => ({} as PlayerController), reply: () => {}, restartConfig: nextConfig };
    await routeSeatMessage(host, 0, JSON.stringify({ type: 'restart' }), hooks);
    expect(nextConfig).not.toHaveBeenCalled();
    await routeSeatMessage(host, 1, JSON.stringify({ type: 'restartRespond', id: 0, accept: true }), hooks);
    expect(nextConfig).toHaveBeenCalledOnce();
    expect(host.getState()!.seed).toBe(99);
  });

  it('validates restart responses', () => {
    expect(isRestartRespond({ type: 'restartRespond', id: 0, accept: true })).toBe(true);
    for (const msg of [null, {}, { type: 'restartRespond', id: -1, accept: true }, { type: 'restartRespond', id: 0, accept: 'yes' }]) {
      expect(isRestartRespond(msg)).toBe(false);
    }
  });
});
