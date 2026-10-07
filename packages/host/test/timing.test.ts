import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtures, type Choice, type DecisionRequest, type PlayerView } from '@mtg-runner/engine';
import { Host, type FromWorker } from '@mtg-runner/host';

afterEach(() => vi.restoreAllMocks());

async function setup() {
  const host = new Host({ holdPriority: true });
  let view: PlayerView | undefined;
  const sink = (message: FromWorker) => {
    if (message.type === 'view' || message.type === 'steps') view = message.view;
  };
  host.connect(0, sink);
  host.connect(1, () => {});
  await host.create({
    seed: 1, format: 'freeform', defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
    ],
  });
  return { host, sink, view: () => view! };
}

function passiveChoice(req: DecisionRequest): Choice {
  if (req.kind === 'mulligan') return { kind: 'mulligan', keep: true };
  if (req.kind === 'discard') return { kind: 'discard', objectIds: req.candidates.slice(0, req.count) };
  if (req.kind === 'attackers') return { kind: 'attackers', attackers: [] };
  if (req.kind === 'blockers') return { kind: 'blockers', blockers: [] };
  return { kind: 'pass' };
}

async function reachTurn(host: Host, turn: number) {
  for (let i = 0; i < 200 && host.getState()!.turn.number < turn; i++) {
    const req = host.getState()!.pending!;
    await host.submit({
      type: 'decide', seat: req.seat, decisionId: req.id,
      choice: passiveChoice(req),
    });
  }
  expect(host.getState()!.turn.number).toBe(turn);
}

describe('table clocks', () => {
  it('attributes bot thinking time to its turn even when one burst spans several turns', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { host, view } = await setup();
    await reachTurn(host, 1);
    host.setBots(new Map([[1, { decide: async (_view, req) => {
      if (_view.turn.active === 1) now += 1000;
      return passiveChoice(req);
    } }]]));
    await reachTurn(host, 3);
    expect(view().timing?.playerElapsedMs?.[0]).toBe(0);
    expect(view().timing?.playerElapsedMs?.[1]).toBeGreaterThan(0);
  });

  it('counts preparation, starts each turn separately, and shares timestamps with all seats', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const { host, view } = await setup();
    expect(view().timing).toMatchObject({ tableStartedAt: 1000, turnStartedAt: null, endedAt: null });
    clock.mockReturnValue(6000);
    await reachTurn(host, 1);
    expect(view().timing).toMatchObject({ tableStartedAt: 1000, turnStartedAt: 6000, endedAt: null });
    clock.mockReturnValue(10000);
    await host.resume();
    expect(view().timing?.turnStartedAt).toBe(6000);
    clock.mockReturnValue(16000);
    await reachTurn(host, 2);
    expect(view().timing?.turnStartedAt).toBe(16000);
    host.connect(1, (m) => {
      if (m.type === 'view') expect(m.view.timing).toEqual(view().timing);
    });
    expect(view().timing?.tableStartedAt).toBe(1000);
    expect(view().timing?.playerElapsedMs).toEqual([10000, 0]);
    expect(view().timing?.turnSeat).toBe(1);
    clock.mockReturnValue(21000);
    await reachTurn(host, 3);
    expect(view().timing?.playerElapsedMs).toEqual([10000, 5000]);
    expect(view().timing?.turnSeat).toBe(0);
    clock.mockReturnValue(24000);
    await reachTurn(host, 4);
    expect(view().timing?.playerElapsedMs).toEqual([13000, 5000]);
  });

  it('preserves clocks across hibernation and freezes them at game over', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const { host } = await setup();
    clock.mockReturnValue(2000);
    await reachTurn(host, 1);
    const restored = new Host();
    restored.restore(JSON.parse(JSON.stringify(host.snapshot())));
    let timing: PlayerView['timing'];
    clock.mockReturnValue(9000);
    restored.connect(0, (m) => { if (m.type === 'view' || m.type === 'steps') timing = m.view.timing; });
    expect(timing!).toMatchObject({ tableStartedAt: 1000, turnStartedAt: 2000, endedAt: null });
    expect(timing!.playerElapsedMs).toEqual([0, 0]);
    expect(timing!.turnSeat).toBe(0);
    await restored.submit({ type: 'concede', seat: 1 });
    expect(timing!.endedAt).toBe(9000);
    clock.mockReturnValue(20000);
    restored.connect(0, (m) => { if (m.type === 'view') expect(m.view.timing?.endedAt).toBe(9000); });
  });

  it('resets clocks when restarting the table', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const { host, view } = await setup();
    await reachTurn(host, 1);
    clock.mockReturnValue(30000);
    await host.restart(0);
    expect(view().timing).toMatchObject({ tableStartedAt: 30000, turnStartedAt: null, endedAt: null });
    expect(view().timing?.playerElapsedMs).toEqual([0, 0]);
  });
});
